import type { AppDatabase, Lesson, Video } from '../db'
import { megabytes } from '../dictionaries'
import { COMING, type VideoSource } from '../videos'
import { DisconnectedError, FullError, type StoredVideo, type VideoStore } from './remote'

// Videos are kept remotely as /videos/<lesson>/<name>, next to the state and apart from it.
// A video only appears there once all of it has arrived, so a listing says all there is to
// know. Each device remembers which version its own video is the same as.

/** How much is sent, or stored on this device, at a time. */
const PART = 8 * 1024 * 1024
const TRIES = 4
/** How much of the start and the end is compared to tell whether two videos are the same. */
const SAMPLE = 64 * 1024

export interface Transfer {
  lessonId: string
  way: 'sending' | 'fetching'
  done: number
  size: number
}

export interface VideoSync {
  db: AppDatabase
  store: VideoStore
  /** Reads a video on this device. */
  read: (video: Video) => Promise<VideoSource | 'ask' | 'gone'>
  /** The setting for lessons without a choice of their own. */
  all: () => boolean
  /** False once syncing was ended. */
  active: () => boolean
  onStored: (stored: StoredVideo[]) => void
  onTransfer: (transfer: Transfer | null) => void
  /** What keeps a lesson's video from syncing, or an empty text when nothing does anymore. */
  onProblem: (lessonId: string, problem: string) => void
  /** Pauses between tries. */
  wait?: (ms: number) => Promise<void>
}

/** A reason to leave one video for later and go on with the next. */
class Problem extends Error {}
/** The video isn't wanted anymore. */
class Stopped extends Error {}

export const wantsVideo = (lesson: Lesson, all: boolean) => lesson.videoSync?.on ?? all

/** The newest stored video of each lesson. */
export function newest(stored: StoredVideo[]): Map<string, StoredVideo> {
  const found = new Map<string, StoredVideo>()
  for (const video of stored) {
    if (video.modified >= (found.get(video.lessonId)?.modified ?? 0)) {
      found.set(video.lessonId, video)
    }
  }
  return found
}

/** Dropbox refuses names with some characters, and so do the systems it copies files to. */
function storedPath(lessonId: string, name: string): string {
  const dot = name.lastIndexOf('.')
  const [stem, ending] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  const safe = (part: string, length: number) =>
    [...part.toWellFormed().replace(/[\\/:*?"<>|\p{Cc}]/gu, '_')].slice(0, length).join('')
  return `/videos/${lessonId}/${safe(stem, 100).trim() || 'video'}${safe(ending, 10).trimEnd()}`
}

const isFull = (error: unknown) => {
  const { name = '', inner } = error as { name?: string; inner?: { name?: string } }
  return `${name} ${inner?.name}`.includes('QuotaExceeded')
}

/** Brings the videos of all lessons that sync them in step. One video moves at a time. */
export async function syncVideos(sync: VideoSync): Promise<void> {
  const { db, store } = sync
  const stored = await store.videos()
  sync.onStored(stored)
  const current = newest(stored)

  // Left behind when sending a replacement was interrupted at the very end.
  const leftovers = stored.filter((v) => v.modified < (current.get(v.lessonId)?.modified ?? 0))
  if (leftovers.length > 0) await store.remove(leftovers.map((v) => v.path))

  const lessons = await db.lessons.toArray()
  const graves = new Set(await db.tombstones.toCollection().primaryKeys())
  // Off means out of Dropbox too. A lesson that merely isn't here may still be on its way.
  const known = new Map(lessons.map((l) => [l.id.toLowerCase(), l]))
  const unwanted = [...new Set(stored.map((v) => v.lessonId))].filter(
    (id) =>
      known.get(id)?.videoSync?.on === false || (!known.has(id) && graves.has(`lesson:${id}`)),
  )
  const unwantedPaths = unwanted.map((id) => `/videos/${id}`)
  if (unwantedPaths.length > 0) {
    await store.remove(unwantedPaths)
    sync.onStored(stored.filter((v) => !unwanted.includes(v.lessonId)))
  }

  const wanted = lessons
    .filter((l) => wantsVideo(l, sync.all()))
    .sort((a, b) => b.openedAt - a.openedAt)
  for (const lesson of lessons) if (!wanted.includes(lesson)) sync.onProblem(lesson.id, '')
  await dropUnfinished(sync, new Set(wanted.map((l) => current.get(l.id.toLowerCase())?.version)))

  for (const lesson of wanted) {
    if (!sync.active()) return
    try {
      await syncVideo(sync, lesson.id, current.get(lesson.id.toLowerCase()))
      sync.onProblem(lesson.id, '')
    } catch (error) {
      if (error instanceof Problem) sync.onProblem(lesson.id, error.message)
      else if (error instanceof FullError) {
        sync.onProblem(lesson.id, "Your Dropbox is full, so this video couldn't be sent.")
      } else if (!(error instanceof Stopped)) throw error
    } finally {
      sync.onTransfer(null)
    }
  }
}

async function syncVideo(sync: VideoSync, lessonId: string, theirs: StoredVideo | undefined) {
  const { db } = sync
  const mine = await db.videos.get(lessonId)
  if (!mine) return theirs && fetchVideo(sync, lessonId, theirs)
  if (mine.copy && mine.synced === theirs?.version) return

  const source = await sync.read(mine)
  if (source === 'gone') {
    if (theirs) return fetchVideo(sync, lessonId, theirs)
    throw new Problem(`${mine.name} can't be found on this device. Open the lesson to choose it.`)
  }
  if (theirs && mine.synced === theirs.version) return
  if (theirs && source !== 'ask' && (await isSame(sync, theirs, source))) {
    await db.videos.update(lessonId, { synced: theirs.version, clash: undefined })
    return
  }
  if (theirs && mine.synced) return fetchVideo(sync, lessonId, theirs)
  if (source === 'ask') {
    throw new Problem(`Open ${mine.name} in its lesson once, so your browser lets Dogear send it.`)
  }
  // Only a video that was chosen to replace the stored one may do so. When another device was
  // faster, or this file was here before the stored one came, both stay until someone decides.
  const replaces = mine.replaces
    ? mine.replaces === theirs?.version
    : (mine.chosenAt ?? 0) >= (theirs?.modified ?? 0)
  if (theirs && !replaces) await clash(sync, lessonId, theirs)
  if (mine.clash) await db.videos.update(lessonId, { clash: undefined })
  await sendVideo(sync, lessonId, mine, source, theirs)
}

async function clash({ db }: VideoSync, lessonId: string, theirs: StoredVideo): Promise<never> {
  // Storing the same again would count as a change, and start another round of syncing.
  if ((await db.videos.get(lessonId))?.clash !== theirs.version) {
    await db.videos.update(lessonId, { clash: theirs.version })
  }
  throw new Problem(
    'Another device has a different video for this lesson. Choose one of them in the options of the lesson.',
  )
}

/** Whether a stored video is this very file. The size alone can be a coincidence. */
async function isSame({ store }: VideoSync, theirs: StoredVideo, source: VideoSource) {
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
 * Settles which of two videos a lesson has, this device's or the one in Dropbox. It then goes
 * to all devices.
 */
export async function chooseVideoFor(db: AppDatabase, lessonId: string, which: 'mine' | 'theirs') {
  const video = await db.videos.get(lessonId)
  if (!video?.clash) return
  await db.videos.update(
    lessonId,
    which === 'mine'
      ? { chosenAt: Date.now(), replaces: video.clash, clash: undefined }
      : // Counts as one that was synced before, so the newer one is fetched.
        { synced: video.replaces ?? 'none', clash: undefined },
  )
}

/** Stops a transfer as soon as it isn't wanted anymore. */
async function stillWanted({ db, active, all }: VideoSync, lessonId: string, mine?: Video) {
  const lesson = await db.lessons.get(lessonId)
  if (!active() || !lesson || !wantsVideo(lesson, all())) throw new Stopped()
  if (mine && (await db.videos.get(lessonId))?.chosenAt !== mine.chosenAt) throw new Stopped()
}

/**
 * Tries a step again after a hiccup. A step that got further counts as a new one, so a long
 * video can have any number of them.
 */
async function persist<T>(sync: VideoSync, step: () => Promise<T>, progress = () => 0): Promise<T> {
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

async function sendVideo(
  sync: VideoSync,
  lessonId: string,
  mine: Video,
  source: VideoSource,
  theirs: StoredVideo | undefined,
) {
  const { db, store } = sync
  const { size } = source
  const room = await store.room()
  if (room !== null && room < size) {
    throw new Problem(
      `Your Dropbox has ${megabytes(room)} left, and ${mine.name} needs ${megabytes(size)}.`,
    )
  }
  const key = `videoUpload:${lessonId}`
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
      const now = newest(await persist(sync, () => store.videos())).get(lessonId.toLowerCase())
      if (now && now.version !== theirs?.version) {
        if (!(await isSame(sync, now, source))) await clash(sync, lessonId, now)
        // It did arrive before, and only the answer got lost.
        await db.meta.delete(key)
        await db.videos.update(lessonId, { synced: now.version, replaces: undefined })
        return
      }
      const path = storedPath(lessonId, mine.name)
      const version = await persist(sync, () => store.finish(name, size, path))
      if (version) {
        await db.meta.delete(key)
        await db.videos.update(lessonId, { synced: version, replaces: undefined })
        const all = await store.videos()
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

const comingOf = async (db: AppDatabase) => ((await db.meta.get(COMING))?.value ?? []) as string[]

async function dropUnfinished({ db }: VideoSync, wanted: Set<string | undefined>) {
  const coming = await comingOf(db)
  const dropped = coming.filter((copy) => !wanted.has(copy))
  if (dropped.length === 0) return
  const used = new Set((await db.videos.toArray()).map((v) => v.copy))
  await db.videoParts
    .where('copy')
    .anyOf(dropped.filter((copy) => !used.has(copy)))
    .delete()
  await db.meta.put({ key: COMING, value: coming.filter((copy) => wanted.has(copy)) })
}

async function fetchVideo(sync: VideoSync, lessonId: string, theirs: StoredVideo) {
  const { db, store } = sync
  const { version: copy, size, name } = theirs
  const mine = await db.videos.get(lessonId)
  const parts = () => db.videoParts.where('copy').equals(copy)
  const noRoom = () =>
    new Problem(`This device doesn't have room for ${name}, which takes ${megabytes(size)}.`)

  const coming = await comingOf(db)
  if (!coming.includes(copy)) await db.meta.put({ key: COMING, value: [...coming, copy] })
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
  await db.transaction('rw', db.videos, db.videoHandles, db.videoParts, db.meta, async () => {
    const before = await db.videos.get(lessonId)
    await db.videos.put({ lessonId, name, time: before?.time ?? 0, synced: copy, copy })
    await db.videoHandles.delete(lessonId)
    if (before?.copy && before.copy !== copy) {
      await db.videoParts.where('copy').equals(before.copy).delete()
    }
    const left = (await comingOf(db)).filter((c) => c !== copy)
    await db.meta.put({ key: COMING, value: left })
  })
}
