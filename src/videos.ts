// Videos are played from where they are. Only their place is remembered, so they take no space.
// The exception is a video that came from another device, which is kept here in pieces.
import { Capacitor, registerPlugin, SystemBars } from '@capacitor/core'
import { db, type Video, type VideoHandle } from './db'
import { chooseFile, isNative } from './platform'

interface VideosPlugin {
  /** Asks for a video with Android's own file chooser. Without `uri`, none was chosen. */
  pick(): Promise<{ uri?: string; name?: string; size?: number }>
  /** Whether the video is still there and may be read, and its size if Android knows it. */
  check(options: { uri: string }): Promise<{ there: boolean; size?: number }>
  /** Reads a part of the video, as base64. */
  read(options: { uri: string; start: number; length: number }): Promise<{ data: string }>
  /** Turns the screen on its side, whatever way the phone is held. */
  sideways(options: { on: boolean }): Promise<void>
}
const Videos = registerPlugin<VideosPlugin>('Videos')

// Chromium has these, but they aren't part of the types yet because other browsers don't.
interface Permission {
  queryPermission(options: { mode: 'read' }): Promise<PermissionState>
  requestPermission(options: { mode: 'read' }): Promise<PermissionState>
}
type Handle = FileSystemFileHandle & Permission
type Picker = (options: {
  id: string
  types: { description: string; accept: Record<string, string[]> }[]
}) => Promise<FileSystemFileHandle[]>

export interface ChosenVideo {
  name: string
  handle?: FileSystemFileHandle
  uri?: string
  /** From a browser that can't remember files. It has to be chosen again next time. */
  file?: File
}

/** What was chosen since the app was opened. */
const chosen = new Map<string, ChosenVideo>()

const TYPES = ['.mp4', '.m4v', '.webm', '.mkv', '.mov', '.ogv']
/** Android serves a video to the app in one piece, which can't be longer than this. */
const ANDROID_LIMIT = 2 ** 31 - 1

export const isVideo = (file: File) =>
  file.type.startsWith('video/') || TYPES.some((type) => file.name.toLowerCase().endsWith(type))

/** Lets the person choose a video. Null when they change their mind. */
export async function chooseVideo(): Promise<ChosenVideo | null> {
  if (isNative) {
    const { uri, name, size } = await Videos.pick()
    if (!uri) return null
    if ((size ?? 0) > ANDROID_LIMIT) {
      throw new Error('This video is over 2 GB, which is more than Dogear can play on a phone.')
    }
    return { uri, name: name || 'Video' }
  }
  const { showOpenFilePicker } = window as { showOpenFilePicker?: Picker }
  if (showOpenFilePicker) {
    try {
      const [handle] = await showOpenFilePicker.call(window, {
        id: 'video',
        types: [{ description: 'Videos', accept: { 'video/*': TYPES } }],
      })
      return handle ? { handle, name: handle.name } : null
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null
      throw error
    }
  }
  const file = await chooseFile(['video/*', ...TYPES].join())
  return file ? { file, name: file.name } : null
}

/** A video that was dropped on the app. Has to be called while the drop is being handled. */
export async function droppedVideo(data: DataTransfer): Promise<ChosenVideo | null> {
  const file = data.files[0]
  if (!file || !isVideo(file)) return null
  const item = data.items[0] as
    | (DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> })
    | undefined
  const handle = await item?.getAsFileSystemHandle?.().catch(() => null)
  return handle?.kind === 'file'
    ? { handle: handle as FileSystemFileHandle, name: file.name }
    : { file, name: file.name }
}

/** Gives a lesson a video, in place of the one it may have. */
export async function attachVideo(lessonId: string, video: ChosenVideo) {
  const { name, uri, handle } = video
  await db.transaction('rw', db.videos, db.videoHandles, async () => {
    const before = await db.videos.get(lessonId)
    const time = before?.name === name ? before.time : 0
    const replaces = before?.synced ?? before?.replaces
    await db.videos.put({
      lessonId,
      name,
      time,
      chosenAt: Date.now(),
      ...(uri && { uri }),
      ...(replaces && { replaces }),
    })
    if (handle) await db.videoHandles.put({ lessonId, handle })
    else await db.videoHandles.delete(lessonId)
  })
  chosen.set(lessonId, video)
}

export interface HeldVideo {
  video: Video | undefined
  handle: VideoHandle | undefined
  chosen: ChosenVideo | undefined
}

/** What a lesson has now, so that `putBack` can bring it back. */
export const holdVideo = async (lessonId: string): Promise<HeldVideo> => ({
  video: await db.videos.get(lessonId),
  handle: await db.videoHandles.get(lessonId),
  chosen: chosen.get(lessonId),
})

export async function putBack(lessonId: string, held: HeldVideo) {
  await db.transaction('rw', db.videos, db.videoHandles, async () => {
    const now = await db.videos.get(lessonId)
    if (!held.video) await db.videos.delete(lessonId)
    else if (!now?.synced || now.synced === held.video.synced) await db.videos.put(held.video)
    else {
      // The other one was already sent, so this one has to replace it there too.
      const { synced: _, ...video } = held.video
      await db.videos.put({ ...video, chosenAt: Date.now(), replaces: now.synced })
    }
    if (held.handle) await db.videoHandles.put(held.handle)
    else await db.videoHandles.delete(lessonId)
  })
  if (held.chosen) chosen.set(lessonId, held.chosen)
  else chosen.delete(lessonId)
}

/** Names of copies that are still coming in. */
export const COMING = 'videosComing'

/**
 * Forgets the videos of deleted lessons, and copies that were replaced. Not done right away, so
 * that both can be undone.
 */
export async function forgetVideos() {
  const videos = await db.videos.toArray()
  const used = new Set(videos.map((v) => v.lessonId))
  const kept = await db.videoHandles.toCollection().primaryKeys()
  await db.videoHandles.bulkDelete(kept.filter((id) => !used.has(id)))
  const coming = ((await db.meta.get(COMING))?.value ?? []) as string[]
  const copies = new Set([...videos.map((v) => v.copy), ...coming])
  const stored = (await db.videoParts.orderBy('copy').uniqueKeys()) as string[]
  await db.videoParts
    .where('copy')
    .anyOf(stored.filter((c) => !copies.has(c)))
    .delete()
}

/**
 * `ask`: the browser wants the person's permission first, which needs a click.
 * `gone`: it has to be chosen again.
 */
type Unavailable = 'ask' | 'gone'
export type OpenedVideo = { src: string; release: () => void } | Unavailable

/** Finds a video that isn't in the Android app's hands. With `ask`, the person may be asked. */
async function findFile(video: Video, ask: boolean): Promise<Blob | Unavailable> {
  if (video.copy) {
    const parts = await db.videoParts.where('copy').equals(video.copy).sortBy('n')
    return parts.length > 0 ? new Blob(parts.map((p) => p.data)) : 'gone'
  }
  const file = chosen.get(video.lessonId)?.file
  if (file) return file
  try {
    const handle = (chosen.get(video.lessonId)?.handle ??
      (await db.videoHandles.get(video.lessonId))?.handle) as Handle | undefined
    if (!handle) return 'gone'
    let allowed = await handle.queryPermission({ mode: 'read' })
    if (allowed === 'prompt' && ask) {
      // Refused without asking anyone when there was no click or key press just before.
      allowed = await handle.requestPermission({ mode: 'read' }).catch(() => 'prompt' as const)
    }
    return allowed === 'granted' ? await handle.getFile() : 'ask'
  } catch {
    return 'gone'
  }
}

/**
 * Whether the file at an address is still there, and its size. On a computer, only a video that
 * Dogear downloaded has an address.
 */
async function checkPlace(uri: string): Promise<{ there: boolean; size?: number }> {
  if (isNative) return Videos.check({ uri })
  const response = await fetch(uri, { method: 'HEAD' }).catch(() => null)
  return response?.ok
    ? { there: true, size: Number(response.headers.get('content-length')) }
    : { there: false }
}

/** With `ask` off, the person is never asked for permission. */
export async function openVideo(video: Video, ask = true): Promise<OpenedVideo> {
  if (video.uri) {
    const { there } = await checkPlace(video.uri)
    const src = isNative ? Capacitor.convertFileSrc(video.uri) : video.uri
    return there ? { src, release: () => {} } : 'gone'
  }
  const file = await findFile(video, ask)
  if (typeof file === 'string') return file
  const src = URL.createObjectURL(file)
  return { src, release: () => URL.revokeObjectURL(src) }
}

/** A video that can be read piece by piece, since a whole one doesn't fit in memory. */
export interface VideoSource {
  size: number
  read(start: number, end: number): Promise<Blob>
}

/** For sending a video. Never asks the person anything. */
export async function readVideo(video: Video): Promise<VideoSource | Unavailable> {
  if (video.uri) {
    const { uri } = video
    const { there, size } = await checkPlace(uri)
    if (!there || !size) return 'gone'
    return {
      size,
      async read(start, end) {
        if (!isNative) {
          return (await fetch(uri, { headers: { Range: `bytes=${start}-${end - 1}` } })).blob()
        }
        const { data } = await Videos.read({ uri, start, length: end - start })
        return (await fetch(`data:application/octet-stream;base64,${data}`)).blob()
      },
    }
  }
  const file = await findFile(video, false)
  if (typeof file === 'string') return file
  return { size: file.size, read: async (start, end) => file.slice(start, end) }
}

/** Fills the whole screen, or goes back. */
export async function fillScreen(on: boolean, wide: boolean) {
  if (isNative) {
    await Promise.all([
      on ? SystemBars.hide() : SystemBars.show(),
      Videos.sideways({ on: on && wide }),
    ])
  } else if (on) await document.documentElement.requestFullscreen?.()
  else if (document.fullscreenElement) await document.exitFullscreen()
}
