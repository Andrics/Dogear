// Videos are played from where they are. Only their place is remembered, so they take no space.
import { Capacitor, registerPlugin, SystemBars } from '@capacitor/core'
import { db, type Video } from './db'
import { isNative } from './platform'

interface VideosPlugin {
  /** Asks for a video with Android's own file chooser. Without `uri`, none was chosen. */
  pick(): Promise<{ uri?: string; name?: string; size?: number }>
  /** Whether the video is still there and may be read. */
  check(options: { uri: string }): Promise<{ there: boolean }>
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

function chooseFile(): Promise<File | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = ['video/*', ...TYPES].join()
    input.onchange = () => resolve(input.files?.[0])
    input.oncancel = () => resolve(undefined)
    input.click()
  })
}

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
  const file = await chooseFile()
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

export async function attachVideo(lessonId: string, video: ChosenVideo) {
  const { name, uri, handle } = video
  chosen.set(lessonId, video)
  await db.transaction('rw', db.videos, db.videoHandles, async () => {
    const before = await db.videos.get(lessonId)
    const time = before?.name === name ? before.time : 0
    await db.videos.put({ lessonId, name, time, ...(uri && { uri }) })
    if (handle) await db.videoHandles.put({ lessonId, handle })
    else await db.videoHandles.delete(lessonId)
  })
}

/** Forgets the videos of deleted lessons. Not done right away, so that deleting can be undone. */
export async function forgetVideos() {
  const used = new Set(await db.videos.toCollection().primaryKeys())
  const kept = await db.videoHandles.toCollection().primaryKeys()
  await db.videoHandles.bulkDelete(kept.filter((id) => !used.has(id)))
}

/**
 * `ask`: the browser wants the person's permission first, which needs a click.
 * `gone`: it has to be chosen again.
 */
export type OpenedVideo = { src: string; release: () => void } | 'ask' | 'gone'

export async function openVideo(video: Video): Promise<OpenedVideo> {
  if (video.uri) {
    const { there } = await Videos.check({ uri: video.uri })
    return there ? { src: Capacitor.convertFileSrc(video.uri), release: () => {} } : 'gone'
  }
  let file = chosen.get(video.lessonId)?.file
  if (!file) {
    try {
      const handle = (chosen.get(video.lessonId)?.handle ??
        (await db.videoHandles.get(video.lessonId))?.handle) as Handle | undefined
      if (!handle) return 'gone'
      let allowed = await handle.queryPermission({ mode: 'read' })
      if (allowed === 'prompt') {
        // Refused without asking anyone when there was no click or key press just before.
        allowed = await handle.requestPermission({ mode: 'read' }).catch(() => 'prompt' as const)
      }
      if (allowed !== 'granted') return 'ask'
      file = await handle.getFile()
    } catch {
      return 'gone'
    }
  }
  const src = URL.createObjectURL(file)
  return { src, release: () => URL.revokeObjectURL(src) }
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
