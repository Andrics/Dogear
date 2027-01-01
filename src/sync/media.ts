import type { AppDatabase, Lesson } from '../db'
import { megabytes } from '../dictionaries'
import { DisconnectedError, FullError, type MediaStore, type StoredMedia } from './remote'

// Videos are kept remotely as /videos/<lesson>/<name> and audio as /audio/<lesson>/<name>, next
// to the state and apart from it. A file only appears there once all of it has arrived, so a
// listing says all there is to know. Each device remembers which version its own file is the
// same as. What differs between audio and video is in a `Shelf`.

/** How much is sent, or stored on this device, at a time. */
const PART = 8 * 1024 * 1024
const TRIES = 4
/** How much of the start and the end is compared to tell whether two files are the same. */
const SAMPLE = 64 * 1024

export interface Transfer {
  lessonId: string
  way: 'sending' | 'fetching'
  done: number
  size: number
}

/** A file that can be read piece by piece, since a whole one may not fit in memory. */
export interface Source {
  size: number
  read(start: number, end: number): Promise<Blob>
}

/** What this device knows about a lesson's own audio or video. */
export interface Held {
  name: string
  /** When the person chose this file. Another file never has the same. */
  chosenAt?: number
  /** The synced version that this is the same as. */
  synced?: string
  /** The synced version that this one was chosen to replace. */
  replaces?: string
  /** A synced version from another device that competes with this one. The person decides. */
  clash?: string
  outdated?: true
}

type Note = Pick<Held, 'chosenAt' | 'synced' | 'replaces' | 'clash'>

/** Where this device keeps the audio or the videos of its lessons. */
export interface Shelf<T extends Held = Held> {
  kind: 'audio' | 'video'
  /** In Dropbox. */
  folder: string
  /** Names, in `meta`, the versions that are still coming in. */
  coming: string
  /** What the person chose for each of these lessons, or null to follow the setting. */
  choices: (lessons: Lesson[]) => Promise<(boolean | null)[]>
  get: (lessonId: string) => Promise<T | undefined>
  /** Whether the app itself keeps this file, so that it can't have been moved. */
  isInside: (mine: T) => boolean
  /** Whether this came from a download that anyone can repeat. It isn't sent, and gives way. */
  isSpare: (mine: T) => boolean
  read: (mine: T) => Promise<Source | 'ask' | 'gone'>
  /** Remembers something about the file `mine`, also when it was replaced in the meantime. */
  note: (lessonId: string, mine: T, change: Note) => Promise<unknown>
  /** Versions whose pieces are in use, and not only on their way. */
  used: () => Promise<Set<string | undefined>>
  /** Gives the lesson a file of which all pieces have arrived. */
  keep: (lessonId: string, theirs: StoredMedia) => Promise<void>
}

export interface MediaSync<T extends Held = Held> {
  db: AppDatabase
  store: MediaStore
  shelf: Shelf<T>
  /** The setting for lessons without a choice of their own. */
  all: () => boolean
  /** False once syncing was ended. */
  active: () => boolean
  onStored: (stored: StoredMedia[]) => void
  onTransfer: (transfer: Transfer | null) => void
  /** What keeps a lesson's file from syncing, or an empty text when nothing does anymore. */
  onProblem: (lessonId: string, problem: string) => void
  /** Pauses between tries. */
  wait?: (ms: number) => Promise<void>
}

/** A reason to leave one file for later and go on with the next. */
class Problem extends Error {}
/** The file isn't wanted anymore. */
class Stopped extends Error {}

/** The newest stored file of each lesson. */
export function newest(stored: StoredMedia[]): Map<string, StoredMedia> {
  const found = new Map<string, StoredMedia>()
  for (const file of stored) {
    if (file.modified >= (found.get(file.lessonId)?.modified ?? 0)) found.set(file.lessonId, file)
  }
  return found
}

/** Dropbox refuses names with some characters, and so do the systems it copies files to. */
function storedPath(
  { folder, kind }: Pick<Shelf, 'folder' | 'kind'>,
  lessonId: string,
  name: string,
): string {
  const dot = name.lastIndexOf('.')
  const [stem, ending] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  const safe = (part: string, length: number) =>
    [...part.toWellFormed().replace(/[\\/:*?"<>|\p{Cc}]/gu, '_')].slice(0, length).join('')
  return `${folder}/${lessonId}/${safe(stem, 100).trim() || kind}${safe(ending, 10).trimEnd()}`
}

const isFull = (error: unknown) => {
  const { name = '', inner } = error as { name?: string; inner?: { name?: string } }
  return `${name} ${inner?.name}`.includes('QuotaExceeded')
}

/** Brings the files of all lessons that sync them in step. One file moves at a time. */
export async function syncMedia<T extends Held>(sync: MediaSync<T>): Promise<void> {
  const { db, store, shelf } = sync
  const stored = await store.stored(shelf.folder)
  sync.onStored(stored)
  const current = newest(stored)

  // Left behind when sending a replacement was interrupted at the very end.
  const leftovers = stored.filter((v) => v.modified < (current.get(v.lessonId)?.modified ?? 0))
  if (leftovers.length > 0) await store.remove(leftovers.map((v) => v.path))

  const lessons = await db.lessons.toArray()
  const choices = await shelf.choices(lessons)
  const graves = new Set(await db.tombstones.toCollection().primaryKeys())
  // Off means out of Dropbox too. A lesson that merely isn't here may still be on its way.
  const known = new Map(lessons.map((l, i) => [l.id.toLowerCase(), choices[i]]))
  const unwanted = [...new Set(stored.map((v) => v.lessonId))].filter(
    (id) => known.get(id) === false || (!known.has(id) && graves.has(`lesson:${id}`)),
  )
  const unwantedPaths = unwanted.map((id) => `${shelf.folder}/${id}`)
  if (unwantedPaths.length > 0) {
    await store.remove(unwantedPaths)
    sync.onStored(stored.filter((v) => !unwanted.includes(v.lessonId)))
  }

  const wanted = lessons
    .filter((_, i) => choices[i] ?? sync.all())
    .sort((a, b) => b.openedAt - a.openedAt)
  for (const lesson of lessons) if (!wanted.includes(lesson)) sync.onProblem(lesson.id, '')
  await dropUnfinished(sync, new Set(wanted.map((l) => current.get(l.id.toLowerCase())?.version)))

  for (const lesson of wanted) {
    if (!sync.active()) return
    try {
      await syncFile(sync, lesson.id, current.get(lesson.id.toLowerCase()))
      sync.onProblem(lesson.id, '')
    } catch (error) {
      if (error instanceof Problem) sync.onProblem(lesson.id, error.message)
      else if (error instanceof FullError) {
        sync.onProblem(lesson.id, `Your Dropbox is full, so this ${shelf.kind} couldn't be sent.`)
      } else if (!(error instanceof Stopped)) throw error
    } finally {
      sync.onTransfer(null)
    }
  }
}

async function syncFile<T extends Held>(
  sync: MediaSync<T>,
  lessonId: string,
  theirs: StoredMedia | undefined,
) {
  const { store, shelf } = sync
  const { kind } = shelf
  const mine = await shelf.get(lessonId)
  if (!mine || shelf.isSpare(mine)) return theirs && fetchFile(sync, lessonId, theirs)
  if (shelf.isInside(mine) && theirs && mine.synced === theirs.version) return

  const source = await shelf.read(mine)
  if (source === 'gone') {
    if (theirs) return fetchFile(sync, lessonId, theirs)
    throw new Problem(`${mine.name} can't be found on this device. Open the lesson to choose it.`)
  }
  if (theirs && mine.synced === theirs.version) return
  if (theirs && source !== 'ask' && (await isSame(store, theirs, source))) {
    await shelf.note(lessonId, mine, { synced: theirs.version, clash: undefined })
    return
  }
  if (theirs && mine.synced) return fetchFile(sync, lessonId, theirs)
  if (source === 'ask') {
    throw new Problem(`Open ${mine.name} in its lesson once, so your browser lets Dogear send it.`)
  }
  // Only a file that was chosen to replace the stored one may do so. When another device was
  // faster, or this file was here before the stored one came, both stay until someone decides.
  const replaces = mine.replaces
    ? mine.replaces === theirs?.version
    : (mine.chosenAt ?? 0) >= (theirs?.modified ?? 0)
  if (theirs && !replaces) await clash(sync, lessonId, mine, theirs)
  if (mine.clash) await shelf.note(lessonId, mine, { clash: undefined })
  // Elsewhere, nobody could tell that it doesn't belong to the text there.
  if (mine.outdated) {
    throw new Problem(`The ${kind} here is for an earlier text. Open the lesson to settle that.`)
  }
  await sendFile(sync, lessonId, mine, source, theirs)
}

async function clash<T extends Held>(
  { shelf }: MediaSync<T>,
  lessonId: string,
  mine: T,
  theirs: StoredMedia,
): Promise<never> {
  // Storing the same again would count as a change, and start another round of syncing.
  if ((await shelf.get(lessonId))?.clash !== theirs.version) {
    await shelf.note(lessonId, mine, { clash: theirs.version })
  }
  throw new Problem(
    `Another device has ${shelf.kind === 'audio' ? 'different audio' : 'a different video'} for this lesson. Choose one of them in the options of the lesson.`,
  )
}

/** Whether a stored file is this very one. The size alone can be a coincidence. */
async function isSame(store: MediaStore, theirs: StoredMedia, source: Source) {
  const { size, version } = theirs
  if (size !== source.size) return false
  for (const from of new Set([0, Math.max(0, size - SAMPLE)])) {
    const wanted = Math.min(SAMPLE, size - from)
    const pieces: Uint8Array[] = []
    let got = 0
    for await (const piece of store.download(version, from)) {
      pieces.push(piece)
      got += piece.length
      if (got >= wanted) break
    }
    const stored = new Uint8Array(await new Blob(pieces as BlobPart[]).arrayBuffer())
    const mine = new Uint8Array(await (await source.read(from, from + wanted)).arrayBuffer())
    if (got < wanted || !mine.every((byte, i) => byte === stored[i])) return false
  }
  return true
}

/**
 * Settles which of two files a lesson has, this device's or the one in Dropbox. It then goes
 * to all devices.
 */
export async function settleClash<T extends Held>(
  shelf: Pick<Shelf<T>, 'get' | 'note'>,
  lessonId: string,
  which: 'mine' | 'theirs',
) {
  const held = await shelf.get(lessonId)
  if (!held?.clash) return
  await shelf.note(
    lessonId,
    held,
    which === 'mine'
      ? { chosenAt: Date.now(), replaces: held.clash, clash: undefined }
      : // Counts as one that was synced before, so the newer one is fetched.
        { synced: held.replaces ?? 'none', clash: undefined },
  )
}

/** Stops a transfer as soon as it isn't wanted anymore. */
async function stillWanted<T extends Held>(
  { db, shelf, active, all }: MediaSync<T>,
  lessonId: string,
  mine?: T,
) {
  const lesson = await db.lessons.get(lessonId)
  if (!active() || !lesson) throw new Stopped()
  const [choice] = await shelf.choices([lesson])
  if (!(choice ?? all())) throw new Stopped()
  if (mine && (await shelf.get(lessonId))?.chosenAt !== mine.chosenAt) throw new Stopped()
}

type Pauses = Pick<MediaSync, 'wait' | 'active'>

/**
 * Tries a step again after a hiccup. A step that got further counts as a new one, so a long
 * file can have any number of them.
 */
async function persist<T>(sync: Pauses, step: () => Promise<T>, progress = () => 0): Promise<T> {
  const wait = sync.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  let reached = progress()
  for (let tried = 1; ; tried++) {
    try {
      return await step()
    } catch (error) {
      const final = [DisconnectedError, FullError, Problem, Stopped].some((e) => error instanceof e)
      if (progress() > reached) tried = 1
      reached = progress()
      if (final || tried >= TRIES || !sync.active()) throw error
      await wait(1000 * 2 ** tried)
    }
  }
}

interface Upload {
  name: string
  offset: number
  size: number
  chosenAt: number
}

async function sendFile<T extends Held>(
  sync: MediaSync<T>,
  lessonId: string,
  mine: T,
  source: Source,
  theirs: StoredMedia | undefined,
) {
  const { db, store, shelf } = sync
  const { size } = source
  const room = await store.room()
  if (room !== null && room < size) {
    throw new Problem(
      `Your Dropbox has ${megabytes(room)} left, and ${mine.name} needs ${megabytes(size)}.`,
    )
  }
  const key = `${shelf.kind}Upload:${lessonId}`
  const chosenAt = mine.chosenAt ?? 0
  const before = (await db.meta.get(key))?.value as Upload | undefined
  let upload = before?.size === size && before.chosenAt === chosenAt ? before : null

  // Dropbox forgets an unfinished upload after a week. Then it starts over, but only once.
  for (let restarted = false; ; restarted = true) {
    if (!upload) {
      upload = { name: await persist(sync, () => store.begin()), offset: 0, size, chosenAt }
      await db.meta.put({ key, value: upload })
    }
    const { name } = upload
    let offset: number | null = upload.offset
    while (offset !== null && offset < size) {
      await stillWanted(sync, lessonId, mine)
      sync.onTransfer({ lessonId, way: 'sending', done: offset, size })
      const at: number = offset
      const end = Math.min(at + PART, size)
      const data = await source.read(at, end).catch(() => null)
      if (data?.size !== end - at) {
        throw new Problem(`${mine.name} can't be read anymore. It may have been changed or moved.`)
      }
      offset = await persist(sync, () => store.append(name, at, data))
      if (offset !== null) await db.meta.put({ key, value: { ...upload, offset } })
    }
    if (offset !== null) {
      await stillWanted(sync, lessonId, mine)
      sync.onTransfer({ lessonId, way: 'sending', done: size, size })
      // Sending takes long enough for another device to have put its own there.
      const now = newest(await persist(sync, () => store.stored(shelf.folder))).get(
        lessonId.toLowerCase(),
      )
      if (now && now.version !== theirs?.version) {
        if (!(await isSame(store, now, source))) await clash(sync, lessonId, mine, now)
        // It did arrive before, and only the answer got lost.
        await db.meta.delete(key)
        await shelf.note(lessonId, mine, { synced: now.version, replaces: undefined })
        return
      }
      const path = storedPath(shelf, lessonId, mine.name)
      const version = await persist(sync, () => store.finish(name, size, path))
      if (version) {
        await db.meta.delete(key)
        await shelf.note(lessonId, mine, { synced: version, replaces: undefined })
        const all = await store.stored(shelf.folder)
        const older = all.filter(
          (v) => v.lessonId === lessonId.toLowerCase() && v.path !== path.toLowerCase(),
        )
        if (older.length > 0) await store.remove(older.map((v) => v.path))
        sync.onStored(all.filter((v) => !older.includes(v)))
        return
      }
    }
    if (restarted) throw new Error("Dropbox isn't answering. Syncing will be tried again later.")
    upload = null
  }
}

export const comingOf = async (db: AppDatabase, key: string) =>
  ((await db.meta.get(key))?.value ?? []) as string[]

/** To be used in the transaction that stores the finished file. */
export async function arrived(db: AppDatabase, key: string, version: string) {
  const left = (await comingOf(db, key)).filter((c) => c !== version)
  await db.meta.put({ key, value: left })
}

async function dropUnfinished<T extends Held>(
  { db, shelf }: MediaSync<T>,
  wanted: Set<string | undefined>,
) {
  const coming = await comingOf(db, shelf.coming)
  const dropped = coming.filter((copy) => !wanted.has(copy))
  if (dropped.length === 0) return
  const used = await shelf.used()
  await db.videoParts
    .where('copy')
    .anyOf(dropped.filter((copy) => !used.has(copy)))
    .delete()
  await db.meta.put({ key: shelf.coming, value: coming.filter((copy) => wanted.has(copy)) })
}

async function fetchFile<T extends Held>(
  sync: MediaSync<T>,
  lessonId: string,
  theirs: StoredMedia,
) {
  const { db, store, shelf } = sync
  const { version: copy, size, name } = theirs
  const mine = await shelf.get(lessonId)
  const parts = () => db.videoParts.where('copy').equals(copy)
  const noRoom = () =>
    new Problem(`This device doesn't have room for ${name}, which takes ${megabytes(size)}.`)

  const coming = await comingOf(db, shelf.coming)
  if (!coming.includes(copy)) await db.meta.put({ key: shelf.coming, value: [...coming, copy] })
  let count = await parts().count()
  let offset = Math.min(count * PART, size)
  const { quota, usage } = (await navigator.storage?.estimate?.().catch(() => null)) ?? {}
  if (quota !== undefined && quota - (usage ?? 0) < size - offset) throw noRoom()

  const keep = async (data: Blob) => {
    try {
      await db.videoParts.put({ copy, n: count, data })
    } catch (error) {
      throw isFull(error) ? noRoom() : error
    }
    count++
    offset += data.size
  }
  const receive = async () => {
    let pieces: BlobPart[] = []
    let held = 0
    let shown = 0
    for await (const piece of store.download(copy, offset)) {
      let rest = piece
      while (rest.length > 0) {
        const taken = rest.slice(0, PART - held)
        rest = rest.subarray(taken.length)
        pieces.push(taken as Uint8Array<ArrayBuffer>)
        held += taken.length
        if (held === PART) {
          await stillWanted(sync, lessonId)
          await keep(new Blob(pieces))
          pieces = []
          held = 0
        }
      }
      if (offset + held - shown > size / 200) {
        shown = offset + held
        sync.onTransfer({ lessonId, way: 'fetching', done: shown, size })
      }
    }
    // An ending that came too early is lost, and asked for again.
    if (offset + held !== size)
      throw new Error("Dropbox isn't answering. Syncing will go on later.")
    if (held > 0) await keep(new Blob(pieces))
  }
  sync.onTransfer({ lessonId, way: 'fetching', done: offset, size })
  await persist(
    sync,
    async () => {
      if (offset < size) await receive()
    },
    () => offset,
  )

  await stillWanted(sync, lessonId, mine)
  await shelf.keep(lessonId, theirs)
}
