import type { AppDatabase, Lesson, Tombstone } from '../db'
import { mergeBookmarks } from './bookmarks'
import {
  type Edition,
  isEdited,
  isSameContent,
  otherVersion,
  otherVersionId,
  sameEdition,
  settle,
} from './edition'
import { isMemory } from './memory'
import type { Activity } from './progress'
import { type SentenceCard, sentenceId } from './sentences'
import { isCredit } from './stories'
import { type Card, isStatus, type Term, termId } from './terms'

export interface Backup {
  app: 'dogear'
  version: 1
  exportedAt: number
  lessons: Lesson[]
  terms: Term[]
  /** Missing from files made before sentences could be saved. */
  sentences: SentenceCard[]
  activity: Activity[]
  tombstones: Tombstone[]
}

export interface MergeResult {
  /** How many lessons, words and sentences were added or updated. */
  lessons: number
  terms: number
  sentences: number
  /** Whether anything at all changed on this device. */
  changed: boolean
}

/** Recordings are left out, because they would make the file far too big to pass around. */
export async function createBackup(db: AppDatabase): Promise<Backup> {
  const tables = [db.lessons, db.terms, db.sentences, db.activity, db.tombstones]
  return db.transaction('r', tables, async () => ({
    app: 'dogear',
    version: 1,
    exportedAt: Date.now(),
    lessons: await db.lessons.toArray(),
    terms: await db.terms.toArray(),
    sentences: await db.sentences.toArray(),
    activity: await db.activity.toArray(),
    tombstones: await db.tombstones.toArray(),
  }))
}

const text = (v: unknown): v is string => typeof v === 'string'
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(text)

const isEdition = (v: Partial<Edition> | null) =>
  !!v &&
  text(v.mark) &&
  number(v.at) &&
  strings(v.replaced) &&
  typeof v.versions === 'object' &&
  v.versions !== null &&
  Object.values(v.versions).every(number)

function isLesson(v: Partial<Lesson> | null): v is Lesson {
  return (
    !!v &&
    [v.id, v.lang, v.title, v.text, v.course].every(text) &&
    [v.order, v.createdAt, v.updatedAt, v.openedAt, v.position, v.furthest].every(number) &&
    [v.finishedAt, v.words, v.sentences].every(number) &&
    strings(v.vocab) &&
    (v.translations === undefined || strings(v.translations)) &&
    (v.bookmarks === undefined ||
      (Array.isArray(v.bookmarks) &&
        v.bookmarks.every((b) => number(b?.sentence) && number(b.at)))) &&
    (v.cues === undefined ||
      (Array.isArray(v.cues) && v.cues.every((c) => number(c?.start) && number(c?.end)))) &&
    (v.starts === undefined || (Array.isArray(v.starts) && v.starts.every(number))) &&
    (v.videoSync === undefined ||
      (number(v.videoSync?.at) && [true, false, null].includes(v.videoSync.on))) &&
    (v.edition === undefined || isEdition(v.edition)) &&
    (v.credit === undefined || isCredit(v.credit))
  )
}

function isCard(v: Partial<Card>): boolean {
  return (
    text(v.meaning) &&
    [v.createdAt, v.updatedAt, v.due].every(number) &&
    isStatus(v.status) &&
    (v.memory === undefined || isMemory(v.memory))
  )
}

function isSentence(v: Partial<SentenceCard> | null): v is SentenceCard {
  return (
    !!v &&
    text(v.lang) &&
    text(v.text) &&
    v.text !== '' &&
    isCard(v) &&
    v.id === sentenceId(v.lang, v.text)
  )
}

function isTerm(v: Partial<Term> | null): v is Term {
  return (
    !!v &&
    [v.id, v.lang, v.text, v.note, v.context].every(text) &&
    isCard(v) &&
    strings(v.parts) &&
    v.parts.length > 0 &&
    v.id === termId(v.lang as string, v.parts)
  )
}

function isActivity(v: Partial<Activity> | null): v is Activity {
  return (
    !!v &&
    [v.id, v.lang, v.date, v.device].every(text) &&
    [v.read, v.saved, v.known, v.reviewed, v.updatedAt].every(number) &&
    (v.time === undefined ||
      (typeof v.time === 'object' && v.time !== null && Object.values(v.time).every(number)))
  )
}

function isTombstone(v: Partial<Tombstone> | null): v is Tombstone {
  return !!v && text(v.id) && number(v.at)
}

export function parseBackup(source: string): Backup {
  let data: Partial<Backup> | null
  try {
    data = JSON.parse(source)
  } catch {
    throw new Error("This isn't a Dogear backup file.")
  }
  if (data?.app !== 'dogear') throw new Error("This isn't a Dogear backup file.")
  if (data.version !== 1) {
    throw new Error('This backup was made by a newer version of Dogear. Update the app first.')
  }
  const list = <T>(value: unknown, valid: (v: never) => boolean): T[] => {
    if (!Array.isArray(value) || !value.every((v) => valid(v as never))) {
      throw new Error('This backup file is damaged, so nothing was imported.')
    }
    return value
  }
  return {
    app: 'dogear',
    version: 1,
    exportedAt: number(data.exportedAt) ? data.exportedAt : 0,
    lessons: list(data.lessons, isLesson),
    terms: list(data.terms, isTerm),
    sentences: list(data.sentences ?? [], isSentence),
    activity: list(data.activity, isActivity),
    tombstones: list(data.tombstones, isTombstone),
  }
}

/**
 * Two copies of one lesson. The text and its timing are settled on their own, see `settle`.
 * For the rest the latest change wins, except that opening a lesson, reading further or
 * changing a bookmark on either device always counts.
 */
function mergeLesson(mine: Lesson, theirs: Lesson): { merged: Lesson; lost?: Lesson } {
  const { winner, edition, lost } = settle(mine, theirs)
  const latest = theirs.updatedAt > mine.updatedAt ? theirs : mine
  // A place in one text means nothing in another, so it only comes along with its own text.
  const sameText = mine.text === theirs.text
  const { cues: _c, translations: _t, edition: _e, ...rest } = sameText ? latest : winner
  const { cues, translations } = winner
  const merged: Lesson = {
    ...rest,
    ...(cues && { cues }),
    ...(translations && { translations }),
    ...(edition && { edition }),
    createdAt: Math.min(mine.createdAt, theirs.createdAt),
    openedAt: Math.max(mine.openedAt, theirs.openedAt),
  }
  const choice =
    (theirs.videoSync?.at ?? 0) > (mine.videoSync?.at ?? 0) ? theirs.videoSync : mine.videoSync
  if (choice) merged.videoSync = choice
  if (sameText) {
    merged.furthest = Math.max(mine.furthest, theirs.furthest)
    merged.finishedAt = Math.max(mine.finishedAt, theirs.finishedAt)
    if (mine.bookmarks || theirs.bookmarks) {
      merged.bookmarks = mergeBookmarks(mine.bookmarks, theirs.bookmarks)
    }
  }
  // Older versions of the app drop it when they change the text, but it still has to be shown.
  const other = latest === mine ? theirs : mine
  if (!merged.credit && other.credit && isEdited(merged, other)) merged.credit = other.credit
  // Older versions of the app only take what has a later time than their own.
  merged.updatedAt = Math.max(mine.updatedAt, theirs.updatedAt)
  const outdone = [mine, theirs].some(
    (l) => l.updatedAt === merged.updatedAt && !(sameContent(l, merged) && sameCredit(l, merged)),
  )
  if (outdone) merged.updatedAt++
  return { merged, ...(lost?.text && { lost }) }
}

const sameCredit = (a: Lesson, b: Lesson) => !a.credit === !b.credit

const sameContent = (a: Lesson, b: Lesson) =>
  sameEdition(a.edition, b.edition) && isSameContent(a, b)

function sameLesson(a: Lesson, b: Lesson): boolean {
  return (
    a.updatedAt === b.updatedAt &&
    a.createdAt === b.createdAt &&
    a.openedAt === b.openedAt &&
    a.furthest === b.furthest &&
    a.finishedAt === b.finishedAt &&
    a.videoSync?.at === b.videoSync?.at &&
    sameCredit(a, b) &&
    JSON.stringify(mergeBookmarks(a.bookmarks)) === JSON.stringify(mergeBookmarks(b.bookmarks)) &&
    sameContent(a, b)
  )
}

/**
 * After a text was replaced by syncing, looks after the audio and video of the old one, which
 * are only on this device.
 */
async function keepMedia(db: AppDatabase, before: Lesson, after: Lesson, copy?: Lesson) {
  const lessonId = before.id
  const recording = await db.recordings.get(lessonId)
  if (recording && copy && (await db.recordings.where('lessonId').equals(copy.id).count()) === 0) {
    await db.recordings.put({ ...recording, lessonId: copy.id })
  }
  if (!before.text || isEdited(before, after)) return
  if (recording) await db.recordings.put({ ...recording, outdated: true })
  await db.videos.update(lessonId, { outdated: true })
}

/**
 * Brings a backup into this device. For each item the most recent change wins, so
 * importing twice, or in either order on two devices, ends in the same place.
 */
export async function mergeBackup(db: AppDatabase, backup: Backup): Promise<MergeResult> {
  const tables = [db.lessons, db.recordings, db.videos, db.pictures, db.terms, db.sentences]
  return db.transaction('rw', [...tables, db.activity, db.tombstones], async () => {
    const before = new Map((await db.tombstones.toArray()).map((t) => [t.id, t.at]))
    const graves = new Map(before)
    for (const t of backup.tombstones) {
      if (t.at > (graves.get(t.id) ?? 0)) graves.set(t.id, t.at)
    }

    const lessons = new Map((await db.lessons.toArray()).map((l) => [l.id, l]))
    const terms = new Map((await db.terms.toArray()).map((t) => [t.id, t]))
    const sentences = new Map((await db.sentences.toArray()).map((s) => [s.id, s]))
    const activity = new Map((await db.activity.toArray()).map((a) => [a.id, a]))
    const newer = <T extends { id: string; updatedAt: number }>(
      mine: Map<string, T>,
      theirs: T[],
      kind: string,
    ) =>
      theirs.filter(
        (item) =>
          item.updatedAt > (mine.get(item.id)?.updatedAt ?? -1) &&
          item.updatedAt > (graves.get(`${kind}:${item.id}`) ?? -1),
      )

    /** Contents that lost their place, each as a lesson of its own. */
    const saved: Lesson[] = []
    const replaced: [before: Lesson, after: Lesson][] = []
    const newLessons = backup.lessons.flatMap((theirs) => {
      if (theirs.updatedAt <= (graves.get(`lesson:${theirs.id}`) ?? -1)) return []
      const mine = lessons.get(theirs.id)
      if (!mine) return [theirs]
      const { merged, lost } = mergeLesson(mine, theirs)
      if (lost) saved.push(otherVersion(lost))
      if (!isSameContent(mine, merged)) replaced.push([mine, merged])
      return sameLesson(mine, merged) ? [] : [merged]
    })
    const known = new Set([...lessons.keys(), ...newLessons.map((l) => l.id)])
    newLessons.push(
      ...saved.filter(
        (l) => !known.has(l.id) && l.updatedAt > (graves.get(`lesson:${l.id}`) ?? -1),
      ),
    )
    const newTerms = newer(terms, backup.terms, 'term')
    const newSentences = newer(sentences, backup.sentences, 'sentence')
    const newActivity = newer(activity, backup.activity, 'activity')
    // Writing nothing would still count as a change to whoever is watching the tables.
    if (newLessons.length > 0) await db.lessons.bulkPut(newLessons)
    if (newTerms.length > 0) await db.terms.bulkPut(newTerms)
    if (newSentences.length > 0) await db.sentences.bulkPut(newSentences)
    if (newActivity.length > 0) await db.activity.bulkPut(newActivity)
    let changed = newLessons.length + newTerms.length + newSentences.length + newActivity.length > 0

    for (const lesson of newLessons) lessons.set(lesson.id, lesson)
    for (const [before, after] of replaced) {
      await keepMedia(db, before, after, lessons.get(otherVersionId(before)))
    }
    for (const term of newTerms) terms.set(term.id, term)
    for (const sentence of newSentences) sentences.set(sentence.id, sentence)
    for (const [id, at] of graves) {
      const split = id.indexOf(':')
      const kind = id.slice(0, split)
      const key = id.slice(split + 1)
      const item = { lesson: lessons, term: terms, sentence: sentences }[kind]?.get(key)
      if (item && item.updatedAt > at) {
        // It was made again after being deleted.
        graves.delete(id)
        if (before.has(id)) await db.tombstones.delete(id)
      } else if (item && kind === 'lesson') {
        changed = true
        await db.lessons.delete(key)
        await db.recordings.delete(key)
        await db.videos.delete(key)
        await db.pictures.delete(key)
      } else if (item) {
        changed = true
        await (kind === 'sentence' ? db.sentences : db.terms).delete(key)
      }
    }
    const newGraves = [...graves].filter(([id, at]) => before.get(id) !== at)
    if (newGraves.length > 0) {
      await db.tombstones.bulkPut(newGraves.map(([id, at]) => ({ id, at })))
    }
    return {
      lessons: newLessons.length,
      terms: newTerms.length,
      sentences: newSentences.length,
      changed,
    }
  })
}
