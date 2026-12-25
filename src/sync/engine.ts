import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import type { AppDatabase, Lesson } from '../db'
import { type Backup, createBackup, mergeBackup, parseBackup } from '../lib/backup'
import type { Cue } from '../lib/importers'
import { buildLesson } from '../lib/lesson'
import type { Remote } from './remote'

// What is kept remotely:
//   /state.json.gz          every word and saved sentence, the activity, what was deleted, and the details of
//                           each lesson except its text
//   /texts/<hash>.json.gz   the text of a lesson, which never changes under the same name
//
// To sync, a device reads the state, merges it with its own, and writes the result only if
// nobody else wrote in between. Otherwise it starts over with the newer state.

const STATE = '/state.json.gz'
const TEXTS = '/texts'
const ATTEMPTS = 6
/** How long texts nobody uses are kept, in case a device still brings the lesson back. */
const KEEP_UNUSED = 30 * 24 * 60 * 60 * 1000

interface Text {
  text: string
  cues?: Cue[]
  translations?: string[]
}

/** A lesson without what can be worked out from its text. */
type Outline = Omit<
  Lesson,
  'text' | 'cues' | 'translations' | 'vocab' | 'words' | 'sentences' | 'split'
> & {
  hash: string
}

interface State extends Omit<Backup, 'lessons' | 'exportedAt'> {
  lessons: Outline[]
}

export interface SyncResult {
  /** Something from another device was brought in. */
  received: boolean
  /** Version of the remote state that this device now matches. */
  version: string
}

const pack = (value: unknown) => gzipSync(strToU8(JSON.stringify(value)))

function unpack(data: Uint8Array): unknown {
  try {
    return JSON.parse(strFromU8(gunzipSync(data)))
  } catch {
    throw new Error('The synced copy is damaged, so nothing on this device was changed.')
  }
}

const textPath = (hash: string) => `${TEXTS}/${hash}.json.gz`

async function hashOf({ text, cues, translations }: Text): Promise<string> {
  const source = JSON.stringify([text, cues ?? null, translations ?? null])
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

const textOf = ({ text, cues, translations }: Lesson): Text => ({
  text,
  ...(cues && { cues }),
  ...(translations && { translations }),
})

/** The same data always gives the same string, whatever order it was stored in. */
function fingerprint(state: State): string {
  const sorted = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sorted)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, sorted(v)]),
    )
  }
  const byId = <T extends { id: string }>(items: T[]) =>
    items.toSorted((a, b) => (a.id < b.id ? -1 : 1))
  return JSON.stringify(
    sorted({
      lessons: byId(state.lessons),
      terms: byId(state.terms),
      sentences: byId(state.sentences),
      activity: byId(state.activity),
      tombstones: byId(state.tombstones),
    }),
  )
}

function parseState(data: Uint8Array): State {
  const state = unpack(data) as State
  // Everything but the lessons looks like a backup, and is checked the same way.
  const {
    lessons: _,
    exportedAt: __,
    ...rest
  } = parseBackup(JSON.stringify({ ...state, lessons: [] }))
  const valid =
    Array.isArray(state.lessons) &&
    state.lessons.every((l) => typeof l?.id === 'string' && /^[0-9a-f]{64}$/.test(l.hash))
  if (!valid) throw new Error('The synced copy is damaged, so nothing on this device was changed.')
  return { ...rest, lessons: state.lessons }
}

async function outline(lesson: Lesson): Promise<Outline> {
  const {
    text: _t,
    cues: _c,
    translations: _r,
    vocab: _v,
    words: _w,
    sentences: _s,
    split: _p,
    ...rest
  } = lesson
  return { ...rest, hash: await hashOf(lesson) }
}

export async function syncOnce(db: AppDatabase, remote: Remote): Promise<SyncResult> {
  let received = false
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const file = await remote.read(STATE)
    const theirs = file && parseState(file.data)
    /** Lessons whose text is missing remotely. They are passed on untouched. */
    const unreadable: Outline[] = []

    if (theirs) {
      const mine = new Map<string, { lesson: Lesson; hash: string }>()
      await db.lessons.each((lesson) => {
        mine.set(lesson.id, { lesson, hash: '' })
      })
      for (const entry of mine.values()) entry.hash = await hashOf(entry.lesson)
      const graves = new Map((await db.tombstones.toArray()).map((t) => [t.id, t.at]))

      const lessons: Lesson[] = []
      for (const { hash, ...details } of theirs.lessons) {
        const local = mine.get(details.id)
        if (local?.hash === hash) {
          lessons.push({ ...local.lesson, ...details })
          continue
        }
        const outdated =
          details.updatedAt <= (local?.lesson.updatedAt ?? -1) ||
          details.updatedAt <= (graves.get(`lesson:${details.id}`) ?? -1)
        if (outdated) continue
        const stored = await remote.read(textPath(hash))
        if (!stored) {
          unreadable.push({ hash, ...details })
          continue
        }
        const text = unpack(stored.data) as Text
        if ((await hashOf(text)) !== hash) {
          throw new Error('The synced copy is damaged, so nothing on this device was changed.')
        }
        lessons.push(buildLesson({ ...text, title: details.title }, details.lang, details))
      }
      const backup = parseBackup(JSON.stringify({ ...theirs, exportedAt: 0, lessons }))
      const merged = await mergeBackup(db, backup)
      received ||= merged.changed
    }

    const { exportedAt: _, lessons, ...rest } = await createBackup(db)
    const outlines = await Promise.all(lessons.map(outline))
    const held = new Set(outlines.map((l) => l.id))
    const gone = new Set(rest.tombstones.map((t) => t.id))
    const ours: State = {
      ...rest,
      lessons: [
        ...outlines,
        ...unreadable.filter((l) => !held.has(l.id) && !gone.has(`lesson:${l.id}`)),
      ],
    }
    if (file && theirs && fingerprint(ours) === fingerprint(theirs)) {
      return { received, version: file.version }
    }

    // Texts go first, so the state never names one that isn't there.
    const uploaded = new Set(theirs?.lessons.map((l) => l.hash))
    for (const [i, { hash }] of outlines.entries()) {
      if (uploaded.has(hash)) continue
      await remote.put(textPath(hash), pack(textOf(lessons[i] as Lesson)))
      uploaded.add(hash)
    }
    const version = await remote.replace(STATE, pack(ours), file?.version ?? null)
    if (version) return { received, version }
  }
  throw new Error('Another device is syncing right now. This one will try again later.')
}

export const remoteVersion = (remote: Remote) => remote.version(STATE)

/** Removes the texts of lessons that were deleted a while ago. */
export async function cleanUp(remote: Remote, now = Date.now()) {
  const file = await remote.read(STATE)
  if (!file) return
  const used = new Set(parseState(file.data).lessons.map((l) => textPath(l.hash)))
  const unused = (await remote.list(TEXTS)).filter(
    (f) => !used.has(f.path) && now - f.modified > KEEP_UNUSED,
  )
  if (unused.length > 0) await remote.remove(unused.map((f) => f.path))
}
