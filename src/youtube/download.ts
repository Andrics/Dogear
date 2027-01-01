// Downloading from YouTube, which only the Windows and Android apps can do. What is downloaded
// becomes a lesson like any other. To take the downloader out of Dogear, see docs/development.md.
import { Capacitor, registerPlugin } from '@capacitor/core'
import { useSyncExternalStore } from 'react'
import { toast } from '../components/Toast'
import { db } from '../db'
import { buildLesson } from '../lib/lesson'
import { cropOf } from '../lib/pictures'
import { preparePicture } from '../pictures'
import { isNative } from '../platform'
import { go } from '../router'
import { addLessons, createStore, setPicture } from '../store'
import { attachVideo } from '../videos'
import { type Choice, type FoundVideo, readCaptions, type Track } from './formats'

export type Problem =
  | 'blocked'
  | 'unreachable'
  | 'damaged'
  | 'space'
  | 'cancelled'
  | 'private'
  | 'gone'
  | 'age'
  | 'members'
  | 'country'
  | 'drm'
  | 'live'
  | 'refused'
  | 'old'
  | 'failed'

interface Progress {
  received: number
  total: number
  /** Everything arrived, and is being put together. */
  joining?: boolean
  /** For so many seconds YouTube doesn't hand over anything yet. */
  waiting?: number
}
interface Answer {
  problem?: Problem
  detail?: string
}
interface Found extends Answer {
  video?: FoundVideo
  /** A JPEG, as bytes from Windows and in base64 from Android. */
  picture?: Uint8Array<ArrayBuffer> | string
}

interface Answers {
  prepare: Answer
  look: Found
  captions: Answer & { captions?: string }
  download: Answer & { uri?: string; name?: string }
  clear: Answer
  remove: Answer
}

interface Downloader {
  /** Whether everything that is needed is here. Null when it can't be, as on another system. */
  has(): Promise<boolean | null>
  cancel(): Promise<unknown>
  run<A extends keyof Answers>(
    action: A,
    what: object,
    onProgress: (progress: Progress) => void,
  ): Promise<Answers[A]>
}

type Plugin = {
  [A in keyof Answers]: (what: object) => Promise<Answers[A]>
} & {
  cancel(): Promise<void>
  addListener(
    name: 'progress',
    listener: (progress: Progress) => void,
  ): Promise<{ remove(): Promise<void> }>
}

function findDownloader(): Downloader | null {
  if (!isNative) return (window as { dogearYouTube?: Downloader }).dogearYouTube ?? null
  const plugin = registerPlugin<Plugin>('YouTube')
  return {
    // On Android, everything comes with the app.
    has: async () => true,
    cancel: () => plugin.cancel(),
    async run(action, what, onProgress) {
      if (action === 'prepare' || action === 'remove') return {}
      const listener = await plugin.addListener('progress', onProgress)
      try {
        return await plugin[action](what)
      } finally {
        void listener.remove()
      }
    },
  }
}

const downloader = findDownloader()
export const canDownload = downloader !== null
/** On Windows, yt-dlp is downloaded first. */
export const needsProgram = !isNative

export const hasProgram = async () => (await downloader?.has()) ?? false
export const cancelDownload = () => void downloader?.cancel()

const MESSAGES: Record<Exclude<Problem, 'blocked' | 'cancelled'>, string> = {
  unreachable: "YouTube can't be reached right now. Check your internet connection and try again.",
  damaged:
    "The download program didn't arrive the way its makers released it, so it won't be used.",
  space: "There isn't enough free space on this device.",
  private: 'This video is private.',
  gone: "This video isn't available. It may have been removed, or the link may be wrong.",
  age: "YouTube only shows this video to people who are signed in, so Dogear can't download it.",
  members: "This video is only for paying members, so Dogear can't download it.",
  country: "The owner hasn't made this video available in your country.",
  drm: "This video is copy-protected, so Dogear can't download it.",
  live: 'This is a live stream. Try again once it has ended.',
  refused:
    'YouTube refused to hand over this video. It does that to some downloads at some times, even when others work. What has arrived is kept, so try again later. If it happens with every video, YouTube has probably changed something.',
  old: 'Downloading needs Android 10 or later.',
  failed:
    "This didn't work. If it happens with every video, YouTube has probably changed something.",
}

export class DownloadError extends Error {
  readonly detail: string
  constructor(problem: keyof typeof MESSAGES, detail = '') {
    super(MESSAGES[problem] ?? MESSAGES.failed)
    this.detail = detail
  }
}
/** Not worth a message, because the person did it or the page shows it. */
class Stopped extends Error {}

const BLOCKED = 'youtubeBlocked'
const ACCEPTED = 'youtubeAccepted'
/** YouTube blocks for up to about this long. */
const BLOCK_TIME = 60 * 60_000

/** When Dogear will ask YouTube for something again. 0 when it isn't blocked. */
export async function blockedUntil(): Promise<number> {
  const until = Number((await db.meta.get(BLOCKED))?.value ?? 0)
  // Also when the clock was changed.
  return until > Date.now() && until <= Date.now() + BLOCK_TIME ? until : 0
}

/** Whether the person has agreed to use this responsibly. */
export const hasAccepted = async () => !!(await db.meta.get(ACCEPTED))
export const accept = () => db.meta.put({ key: ACCEPTED, value: Date.now() })

export interface Job {
  stage: 'idle' | 'preparing' | 'looking' | 'captions' | 'downloading' | 'joining' | 'saving'
  received: number
  total: number
  /** In seconds, until YouTube hands over the files. */
  waiting: number
  video: FoundVideo | null
  picture: Blob | null
  problem: DownloadError | null
}

const store = createStore<Job>({
  stage: 'idle',
  received: 0,
  total: 0,
  waiting: 0,
  video: null,
  picture: null,
  problem: null,
})
const update = (change: Partial<Job>) => store.set({ ...store.get(), ...change })
export const useJob = () => useSyncExternalStore(store.subscribe, store.get)
export const forgetVideo = () => update({ video: null, picture: null, problem: null })

async function run<A extends keyof Answers>(action: A, what: object = {}): Promise<Answers[A]> {
  if (!downloader) throw new DownloadError('failed')
  const answer = await downloader.run(action, what, ({ received, total, joining, waiting = 0 }) =>
    update({ received, total, waiting, ...(joining && { stage: 'joining' as const }) }),
  )
  const { problem, detail } = answer
  if (problem === 'blocked') {
    await db.meta.put({ key: BLOCKED, value: Date.now() + BLOCK_TIME })
    throw new Stopped()
  }
  if (problem === 'cancelled') throw new Stopped()
  if (problem) throw new DownloadError(problem, detail)
  return answer
}

/** Does one thing at a time, and remembers what went wrong for the page to show. */
async function job(work: () => Promise<void>) {
  if (store.get().stage !== 'idle' || (await blockedUntil())) return
  update({ problem: null, received: 0, total: 0, waiting: 0 })
  try {
    await work()
  } catch (error) {
    if (error instanceof Stopped) return
    update({
      problem: error instanceof DownloadError ? error : new DownloadError('failed', String(error)),
    })
  } finally {
    update({ stage: 'idle' })
  }
}

/** Finds out what there is of a video. */
export const look = (id: string) =>
  job(async () => {
    update({ stage: 'preparing', video: null, picture: null })
    await run('prepare')
    update({ stage: 'looking' })
    const { video, picture } = await run('look', { id })
    if (!video) throw new DownloadError('failed')
    if (video.live) throw new DownloadError('live')
    const data =
      typeof picture === 'string' ? Uint8Array.from(atob(picture), (c) => c.charCodeAt(0)) : picture
    update({ video, picture: data ? new Blob([data], { type: 'image/jpeg' }) : null })
  })

export interface Wanted {
  lang: string
  title: string
  choice: Choice
  track: Track | null
}

/** Downloads a video and makes a lesson of it. Goes on while the person is somewhere else. */
export const download = ({ lang, title, choice, track }: Wanted) =>
  job(async () => {
    const { video, picture } = store.get()
    if (!video) return
    const filmed = choice.formats.some((f) => f.video)
    // These are small, so a problem with them shows before the long part.
    let text = { text: '', cues: [] as { start: number; end: number }[] }
    if (track) {
      update({ stage: 'captions' })
      const { id, auto } = track
      const { captions } = await run('captions', { id: video.id, track: id, auto })
      text = readCaptions(captions ?? '{}')
    }
    update({ stage: 'downloading', total: choice.size })
    const { uri, name } = await run('download', {
      id: video.id,
      formats: choice.formats.map((f) => f.id),
    })
    if (!uri || !name) throw new DownloadError('failed')
    update({ stage: 'saving' })
    const lesson = buildLesson(
      { title: title.trim() || video.title, ...text, ...(!text.text && { cues: undefined }) },
      lang,
    )
    if (filmed) {
      await addLessons([lesson])
      await attachVideo(lesson.id, {
        uri: isNative ? uri : new URL(uri, `${window.location.origin}/`).href,
        name,
      })
    } else {
      await addLessons([lesson], await fetchRecording(uri, name))
      await run('clear').catch(() => {})
    }
    if (picture) {
      // The lesson is fine without one.
      await addPicture(lesson.id, picture).catch(() => {})
    }
    forgetVideo()
    // A lesson without text has nothing to read yet, but a video can be watched.
    const path = `${filmed ? 'watch' : text.text ? 'read' : 'subtitles'}/${lesson.id}`
    if (window.location.hash === '#/youtube') go(path)
    else toast(`${lesson.title} is in your library`, { label: 'Open', run: () => go(path) })
  })

async function fetchRecording(uri: string, name: string): Promise<File> {
  const response = await fetch(
    isNative ? Capacitor.convertFileSrc(uri) : new URL(uri, `${window.location.origin}/`),
  )
  if (!response.ok) throw new DownloadError('failed', `Answered ${response.status}`)
  const type = name.endsWith('.webm') ? 'audio/webm' : 'audio/mp4'
  return new File([await response.blob()], name, { type })
}

async function addPicture(lessonId: string, file: Blob) {
  const { data, ...size } = await preparePicture(file)
  // YouTube puts black bars above and below a wide picture.
  const crop = cropOf(size, { shape: 'wide', zoom: 1, x: 0.5, y: 0.5 })
  await setPicture(lessonId, { image: { ...size, shape: 'wide', crop }, data })
}

export const removeProgram = () =>
  job(async () => {
    await run('remove')
    update({ video: null, picture: null })
  })
