import type { AppDatabase, Lesson, Tombstone } from '../db'
import type { Activity } from './progress'
import { isStatus, type Term, termId } from './terms'

export interface Backup {
  app: 'dogear'
  version: 1
  exportedAt: number
  lessons: Lesson[]
  terms: Term[]
  activity: Activity[]
  tombstones: Tombstone[]
}

export interface MergeResult {
  lessons: number
  terms: number
}

/** Recordings are left out, because they would make the file far too big to pass around. */
export async function createBackup(db: AppDatabase): Promise<Backup> {
  return db.transaction('r', db.lessons, db.terms, db.activity, db.tombstones, async () => ({
    app: 'dogear',
    version: 1,
    exportedAt: Date.now(),
    lessons: await db.lessons.toArray(),
    terms: await db.terms.toArray(),
    activity: await db.activity.toArray(),
    tombstones: await db.tombstones.toArray(),
  }))
}

const text = (v: unknown): v is string => typeof v === 'string'
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(text)

function isLesson(v: Partial<Lesson> | null): v is Lesson {
  return (
    !!v &&
    [v.id, v.lang, v.title, v.text, v.course].every(text) &&
    [v.order, v.createdAt, v.updatedAt, v.openedAt, v.position, v.furthest].every(number) &&
    [v.finishedAt, v.words, v.sentences].every(number) &&
    strings(v.vocab) &&
    (v.translations === undefined || strings(v.translations)) &&
    (v.cues === undefined ||
      (Array.isArray(v.cues) && v.cues.every((c) => number(c?.start) && number(c?.end))))
  )
}

function isTerm(v: Partial<Term> | null): v is Term {
  return (
    !!v &&
    [v.id, v.lang, v.text, v.meaning, v.note, v.context].every(text) &&
    [v.createdAt, v.updatedAt, v.due].every(number) &&
    isStatus(v.status) &&
    strings(v.parts) &&
    v.parts.length > 0 &&
    v.id === termId(v.lang as string, v.parts)
  )
}

function isActivity(v: Partial<Activity> | null): v is Activity {
  return (
    !!v &&
    [v.id, v.lang, v.date, v.device].every(text) &&
    [v.read, v.saved, v.known, v.reviewed, v.updatedAt].every(number)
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
    activity: list(data.activity, isActivity),
    tombstones: list(data.tombstones, isTombstone),
  }
}

/**
 * Brings a backup into this device. For each item the most recent change wins, so
 * importing twice, or in either order on two devices, ends in the same place.
 */
export async function mergeBackup(db: AppDatabase, backup: Backup): Promise<MergeResult> {
  const tables = [db.lessons, db.recordings, db.terms, db.activity, db.tombstones]
  return db.transaction('rw', tables, async () => {
    const graves = new Map((await db.tombstones.toArray()).map((t) => [t.id, t.at]))
    for (const t of backup.tombstones) {
      if (t.at > (graves.get(t.id) ?? 0)) graves.set(t.id, t.at)
    }

    const lessons = new Map((await db.lessons.toArray()).map((l) => [l.id, l]))
    const terms = new Map((await db.terms.toArray()).map((t) => [t.id, t]))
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

    const newLessons = newer(lessons, backup.lessons, 'lesson')
    const newTerms = newer(terms, backup.terms, 'term')
    await db.lessons.bulkPut(newLessons)
    await db.terms.bulkPut(newTerms)
    await db.activity.bulkPut(newer(activity, backup.activity, 'activity'))

    for (const lesson of newLessons) lessons.set(lesson.id, lesson)
    for (const term of newTerms) terms.set(term.id, term)
    for (const [id, at] of graves) {
      const split = id.indexOf(':')
      const kind = id.slice(0, split)
      const key = id.slice(split + 1)
      const item = kind === 'lesson' ? lessons.get(key) : terms.get(key)
      if (item && item.updatedAt > at) {
        // It was made again after being deleted.
        graves.delete(id)
        await db.tombstones.delete(id)
      } else if (item && kind === 'lesson') {
        await db.lessons.delete(key)
        await db.recordings.delete(key)
      } else if (item) {
        await db.terms.delete(key)
      }
    }
    await db.tombstones.bulkPut([...graves].map(([id, at]) => ({ id, at })))
    return { lessons: newLessons.length, terms: newTerms.length }
  })
}
