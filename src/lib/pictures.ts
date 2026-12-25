import type { AppDatabase } from '../db'

/** The part of a picture that shows, as shares of its width and height. */
export interface Crop {
  x: number
  y: number
  w: number
  h: number
}

export interface Image {
  /** SHA-256 of the file, which also names it when syncing. */
  hash: string
  width: number
  height: number
  /** What was picked in the editor. Only `crop` decides what shows. */
  shape: string
  crop: Crop
}

/** What is known about a lesson's picture, without the picture. */
export interface PictureInfo {
  lessonId: string
  /** When it was last changed. It has its own time, so reading or editing a lesson never undoes it. */
  at: number
  /** Null once it was removed, which is remembered so that syncing doesn't bring it back. */
  image: Image | null
}

export interface Picture extends PictureInfo {
  /** The file, always a JPEG. Missing once it was removed. */
  data?: Blob
}

/** Width divided by height. The whole picture keeps its own. */
export const SHAPES = [
  { id: 'whole', name: 'Whole', ratio: null },
  { id: 'wide', name: 'Wide', ratio: 16 / 9 },
  { id: 'classic', name: 'Classic', ratio: 4 / 3 },
  { id: 'square', name: 'Square', ratio: 1 },
  { id: 'tall', name: 'Tall', ratio: 2 / 3 },
] as const

export type Shape = (typeof SHAPES)[number]['id']
export const isShape = (v: unknown): v is Shape => SHAPES.some((s) => s.id === v)

export const MAX_ZOOM = 3
const SHORT_SIDE = 640
const LONG_SIDE = 1600
/** Far more than Dogear ever makes, so anything bigger didn't come from it. */
const MAX_BYTES = 5e6

export interface Framing {
  shape: Shape
  /** 1 shows as much as the shape allows. */
  zoom: number
  /** The middle of the part that shows, as shares of the width and height. */
  x: number
  y: number
}

type Size = Pick<Image, 'width' | 'height'>
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** The largest part of a picture that has the given shape. */
function largest({ width, height }: Size, shape: Shape) {
  const own = width / height
  const ratio = SHAPES.find((s) => s.id === shape)?.ratio ?? own
  return ratio >= own ? { w: 1, h: own / ratio } : { w: ratio / own, h: 1 }
}

/** The part that shows, moved where needed so that it never leaves the picture. */
export function cropOf(size: Size, { shape, zoom, x, y }: Framing): Crop {
  const most = largest(size, shape)
  const scale = shape === 'whole' ? 1 : clamp(zoom, 1, MAX_ZOOM)
  const w = most.w / scale
  const h = most.h / scale
  return { x: clamp(x - w / 2, 0, 1 - w), y: clamp(y - h / 2, 0, 1 - h), w, h }
}

/** The settings that lead to a saved picture, so that it can be adjusted later. */
export function framingOf(image: Image): Framing {
  const { crop } = image
  const shape = isShape(image.shape) ? image.shape : 'whole'
  return {
    shape,
    zoom: clamp(largest(image, shape).w / crop.w, 1, MAX_ZOOM),
    x: crop.x + crop.w / 2,
    y: crop.y + crop.h / 2,
  }
}

/** Width divided by height of the part that shows. */
export const ratioOf = ({ width, height, crop }: Pick<Image, 'width' | 'height' | 'crop'>) =>
  (crop.w * width) / (crop.h * height)

/** The size a picture is kept at: sharp enough to zoom in on, and small to store. */
export function storedSize({ width, height }: Size): Size {
  const short = Math.min(width, height)
  const long = Math.max(width, height)
  const scale = Math.min(1, SHORT_SIDE / short, LONG_SIDE / long)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export async function hashOfFile(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export const jpeg = (data: Uint8Array<ArrayBuffer>) => new Blob([data], { type: 'image/jpeg' })

/** Whether a file is what its description says. */
export const isFileOf = async (image: Image, data: Uint8Array<ArrayBuffer>) =>
  data.length <= MAX_BYTES &&
  data[0] === 0xff &&
  data[1] === 0xd8 &&
  (await hashOfFile(data)) === image.hash

const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const share = (v: unknown) => number(v) && v >= 0 && v <= 1

function isImage(v: Partial<Image> | null | undefined): v is Image {
  const crop = v?.crop
  return (
    typeof v?.hash === 'string' &&
    /^[0-9a-f]{64}$/.test(v.hash) &&
    [v.width, v.height].every((size) => number(size) && size > 0) &&
    typeof v.shape === 'string' &&
    !!crop &&
    [crop.x, crop.y, crop.w, crop.h].every(share) &&
    crop.w > 0 &&
    crop.h > 0
  )
}

export function isPictureInfo(v: Partial<PictureInfo> | null): v is PictureInfo {
  return (
    !!v && typeof v.lessonId === 'string' && number(v.at) && (v.image === null || isImage(v.image))
  )
}

/** The latest change wins. Every device decides a tie the same way. */
export function isNewer(theirs: PictureInfo, mine: PictureInfo | undefined): boolean {
  if (!mine || theirs.at !== mine.at) return theirs.at > (mine?.at ?? -1)
  const order = ({ image }: PictureInfo) =>
    image
      ? [image.hash, image.shape, image.crop.x, image.crop.y, image.crop.w, image.crop.h].join()
      : ''
  return order(theirs) > order(mine)
}

/** Brings pictures in for the lessons that are here. Returns how many changed. */
export async function mergePictures(db: AppDatabase, pictures: Picture[]): Promise<number> {
  if (pictures.length === 0) return 0
  return db.transaction('rw', db.lessons, db.pictures, async () => {
    const ids = pictures.map((p) => p.lessonId)
    const lessons = await db.lessons.where('id').anyOf(ids).primaryKeys()
    const held = new Set(lessons)
    const mine = await db.pictures.bulkGet(ids)
    const changed = pictures.filter((p, i) => held.has(p.lessonId) && isNewer(p, mine[i]))
    // Writing nothing would still count as a change to whoever is watching the table.
    if (changed.length > 0) await db.pictures.bulkPut(changed)
    return changed.length
  })
}

interface SavedPicture extends PictureInfo {
  /** Base64. */
  data?: string
}

/** Pictures the way a backup file holds them. */
export async function savePictures(db: AppDatabase): Promise<SavedPicture[]> {
  const pictures = await db.pictures.toArray()
  return Promise.all(
    pictures.map(async ({ data, ...info }) => {
      if (!data) return info
      let text = ''
      for (const byte of new Uint8Array(await data.arrayBuffer())) text += String.fromCharCode(byte)
      return { ...info, data: btoa(text) }
    }),
  )
}

/** Reads the pictures of a backup file. Files from before there were any have none. */
export async function readPictures(source: string): Promise<Picture[]> {
  const list: unknown = JSON.parse(source)?.pictures ?? []
  const damaged = () => new Error('This backup file is damaged, so nothing was imported.')
  if (!Array.isArray(list)) throw damaged()
  return Promise.all(
    list.map(async (item: SavedPicture | null) => {
      if (!isPictureInfo(item)) throw damaged()
      const { data, ...info } = item as SavedPicture
      if (!info.image) return info
      let file: Uint8Array<ArrayBuffer>
      try {
        file = Uint8Array.from(atob(data ?? ''), (c) => c.charCodeAt(0))
      } catch {
        throw damaged()
      }
      if (!(await isFileOf(info.image, file))) throw damaged()
      return { ...info, data: jpeg(file) }
    }),
  )
}
