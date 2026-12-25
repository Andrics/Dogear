import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import type { AppDatabase } from '../db'
import {
  isFileOf,
  isNewer,
  isPictureInfo,
  jpeg,
  mergePictures,
  type Picture,
  type PictureInfo,
} from '../lib/pictures'
import type { SyncResult } from './engine'
import type { Remote } from './remote'

// Lesson pictures are kept apart from everything else that syncs:
//   /pictures.json.gz       which picture each lesson has, and the part of it that shows
//   /pictures/<hash>.jpg    a picture, which never changes under the same name
//
// Versions of Dogear from before there were pictures don't know these files. So they can't
// drop anything from them, and nothing about pictures can get in the way of lessons and words.

const INDEX = '/pictures.json.gz'
const FILES = '/pictures'
const ATTEMPTS = 6
/** How long pictures nobody uses are kept, in case a device still brings one back. */
const KEEP_UNUSED = 30 * 24 * 60 * 60 * 1000

const filePath = (hash: string) => `${FILES}/${hash}.jpg`

function parseIndex(data: Uint8Array): PictureInfo[] {
  let index: { version?: unknown; pictures?: unknown } | null = null
  try {
    index = JSON.parse(strFromU8(gunzipSync(data)))
  } catch {}
  if (typeof index?.version === 'number' && index.version > 1) {
    throw new Error('Your lesson pictures were synced by a newer version of Dogear. Update it.')
  }
  if (!Array.isArray(index?.pictures) || !index.pictures.every(isPictureInfo)) {
    throw new Error('The synced lesson pictures are damaged, so none were changed here.')
  }
  return index.pictures
}

/** The same pictures always give the same string. */
const fingerprint = (pictures: PictureInfo[]) =>
  JSON.stringify(
    pictures
      .map(({ lessonId, at, image }) => [
        lessonId,
        at,
        image && [image.hash, image.shape, image.crop.x, image.crop.y, image.crop.w, image.crop.h],
      ])
      .sort(([a], [b]) => ((a as string) < (b as string) ? -1 : 1)),
  )

/** Brings pictures in step. Lessons have to be synced first, since a picture needs its lesson. */
export async function syncPictures(db: AppDatabase, remote: Remote): Promise<SyncResult> {
  let received = false
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const file = await remote.read(INDEX)
    const theirs = file ? parseIndex(file.data) : []

    const lessons = new Set(await db.lessons.toCollection().primaryKeys())
    const before = new Map((await db.pictures.toArray()).map((p) => [p.lessonId, p]))
    const incoming: Picture[] = []
    for (const info of theirs) {
      const mine = before.get(info.lessonId)
      if (!lessons.has(info.lessonId) || !isNewer(info, mine)) continue
      const { image } = info
      if (!image) incoming.push(info)
      else if (mine?.data && mine.image?.hash === image.hash) {
        incoming.push({ ...info, data: mine.data })
      } else {
        const stored = await remote.read(filePath(image.hash))
        const data = stored && new Uint8Array(stored.data)
        // One that is missing or damaged is left as it is, so it may still arrive later.
        if (data && (await isFileOf(image, data))) incoming.push({ ...info, data: jpeg(data) })
      }
    }
    if ((await mergePictures(db, incoming)) > 0) received = true

    const held = await db.pictures.toArray()
    const mine = new Map(held.map((p) => [p.lessonId, p]))
    const gone = new Set(await db.tombstones.toCollection().primaryKeys())
    // What this device can't use yet is passed on untouched.
    const passedOn = theirs.filter(
      (p) => isNewer(p, mine.get(p.lessonId)) && !gone.has(`lesson:${p.lessonId}`),
    )
    const skipped = new Set(passedOn.map((p) => p.lessonId))
    const sent = held.filter((p) => !skipped.has(p.lessonId))
    const ours: PictureInfo[] = [...sent.map(({ data: _, ...info }) => info), ...passedOn]
    if (fingerprint(ours) === fingerprint(theirs)) {
      return { received, version: file?.version ?? '' }
    }

    // Files go first, so the index never names one that isn't there.
    const uploaded = new Set(theirs.map((p) => p.image?.hash))
    for (const { image, data } of sent) {
      if (!image || !data || uploaded.has(image.hash)) continue
      await remote.put(filePath(image.hash), new Uint8Array(await data.arrayBuffer()))
      uploaded.add(image.hash)
    }
    const index = gzipSync(strToU8(JSON.stringify({ version: 1, pictures: ours })))
    const version = await remote.replace(INDEX, index, file?.version ?? null)
    if (version) return { received, version }
  }
  throw new Error('Another device is syncing right now. This one will try again later.')
}

export const picturesVersion = async (remote: Remote) => (await remote.version(INDEX)) ?? ''

/** Removes pictures that no lesson has had for a while. */
export async function cleanUpPictures(remote: Remote, now = Date.now()) {
  const file = await remote.read(INDEX)
  if (!file) return
  const used = new Set(parseIndex(file.data).map((p) => p.image && filePath(p.image.hash)))
  const unused = (await remote.list(FILES)).filter(
    (f) => !used.has(f.path) && now - f.modified > KEEP_UNUSED,
  )
  if (unused.length > 0) await remote.remove(unused.map((f) => f.path))
}
