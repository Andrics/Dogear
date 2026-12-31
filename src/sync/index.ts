import Dexie from 'dexie'
import { useSyncExternalStore } from 'react'
import { db } from '../db'
import { createStore, getSettings, loadVocabulary } from '../store'
import { readVideo } from '../videos'
import { cutsVersion, syncCuts } from './cuts'
import { authorizeUrl, createVerifier, DropboxRemote, redeemCode } from './dropbox'
import { cleanUp, remoteVersion, syncOnce } from './engine'
import { cleanUpPictures, picturesVersion, syncPictures } from './pictures'
import { DisconnectedError, type StoredVideo } from './remote'
import { chooseVideoFor, newest, syncVideos, type Transfer } from './videos'

/**
 * Identifies Dogear to Dropbox. It isn't a secret: every app without a server shows it.
 * Set it to nothing to build without sync.
 */
export const APP_KEY: string = import.meta.env.VITE_DROPBOX_APP_KEY ?? 'sainoayt945ca4y'

const SECOND = 1000
const MINUTE = 60 * SECOND
/** How long to wait after a change, so that a page of taps is one upload. */
const SETTLE = 15 * SECOND
const CHECK_EVERY = 5 * MINUTE
const CLEAN_EVERY = 7 * 24 * 60 * MINUTE

export interface SyncStatus {
  connected: boolean
  busy: boolean
  /** When this device last matched the synced copy. */
  syncedAt: number
  error: string
}

const status = createStore<SyncStatus>({ connected: false, busy: false, syncedAt: 0, error: '' })
export const useSyncStatus = () => useSyncExternalStore(status.subscribe, status.get)
const update = (change: Partial<SyncStatus>) => status.set({ ...status.get(), ...change })

export interface VideoStatus {
  /** What is in Dropbox, by lesson. Null until it is known. */
  stored: Map<string, StoredVideo> | null
  transfer: Transfer | null
  /** Why a lesson's video isn't in step. */
  problems: Map<string, string>
}

const NO_VIDEOS: VideoStatus = { stored: null, transfer: null, problems: new Map() }
const videoStatus = createStore(NO_VIDEOS)
export const useVideoStatus = () => useSyncExternalStore(videoStatus.subscribe, videoStatus.get)
const updateVideos = (change: Partial<VideoStatus>) =>
  videoStatus.set({ ...videoStatus.get(), ...change })

let remote: DropboxRemote | null = null
/** Changes made here that haven't been sent. A fresh start can't know, so it assumes some. */
let unsent = true
let knownVersion = ''
let unsentPictures = true
let knownPictures = ''
let unsentCuts = true
let knownCuts = ''
let timer: ReturnType<typeof setTimeout> | undefined

const read = async <T>(key: string) => (await db.meta.get(key))?.value as T | undefined

/** Says what went wrong, unless it's only that the device is offline. */
async function explain(error: unknown) {
  if (error instanceof DisconnectedError) await forget()
  // Being offline is normal, and the last sync time already tells the story.
  if (!navigator.onLine && !(error instanceof DisconnectedError)) return
  const known = error instanceof Error && !(error instanceof TypeError)
  update({ error: known ? error.message : "Dropbox can't be reached right now." })
}

async function run() {
  if (!remote || status.get().busy) return
  const connection = remote
  update({ busy: true, error: '' })
  try {
    if (!(await runLessons(connection))) return
    await runCuts(connection)
    // After lessons and words are safe, so that a problem with a picture never holds them up.
    await runPictures(connection)
  } finally {
    update({ busy: false })
  }
  // Not waited for, since videos can take hours and words shouldn't wait for them.
  void runVideos()
}

async function due(key: string) {
  return Date.now() - ((await read<number>(key)) ?? 0) > CLEAN_EVERY
}

/** Returns whether it worked. */
async function runLessons(connection: DropboxRemote): Promise<boolean> {
  try {
    if (unsent || (await remoteVersion(connection)) !== knownVersion) {
      unsent = false
      const result = await syncOnce(db, connection)
      knownVersion = result.version
      // A lesson that just arrived may have a picture waiting for it.
      unsentPictures = true
      if (result.received) await loadVocabulary(getSettings().lang)
      if (await due('syncCleanedAt')) {
        await cleanUp(connection)
        await db.meta.put({ key: 'syncCleanedAt', value: Date.now() })
      }
    }
    if (connection === remote) update({ syncedAt: Date.now() })
    await db.meta.put({ key: 'syncedAt', value: Date.now() })
  } catch (error) {
    unsent = true
    if (connection === remote) await explain(error)
    return false
  }
  return true
}

async function runCuts(connection: DropboxRemote) {
  if (connection !== remote) return
  try {
    if (!unsentCuts && (await cutsVersion(connection)) === knownCuts) return
    unsentCuts = false
    const result = await syncCuts(db, connection)
    knownCuts = result.version
    if (result.received) await loadVocabulary(getSettings().lang)
  } catch (error) {
    unsentCuts = true
    if (connection === remote) await explain(error)
  }
}

async function runPictures(connection: DropboxRemote) {
  if (connection !== remote) return
  try {
    if (!unsentPictures && (await picturesVersion(connection)) === knownPictures) return
    unsentPictures = false
    knownPictures = (await syncPictures(db, connection)).version
    if (await due('picturesCleanedAt')) {
      await cleanUpPictures(connection)
      await db.meta.put({ key: 'picturesCleanedAt', value: Date.now() })
    }
  } catch (error) {
    unsentPictures = true
    if (connection === remote) await explain(error)
  }
}

let videosRunning = false
/** Something changed while videos were being synced, so it has to be looked at once more. */
let videosAgain = false

async function runVideos() {
  videosAgain = true
  if (videosRunning) return
  videosRunning = true
  const work = async () => {
    while (videosAgain && remote) {
      videosAgain = false
      const connection = remote
      await syncVideos({
        db,
        store: connection,
        read: readVideo,
        all: () => getSettings().syncVideos,
        active: () => connection === remote,
        onStored: (stored) => updateVideos({ stored: newest(stored) }),
        onTransfer: (transfer) => updateVideos({ transfer }),
        onProblem: (lessonId, problem) => {
          const { problems } = videoStatus.get()
          if ((problems.get(lessonId) ?? '') === problem) return
          const next = new Map(problems)
          if (problem) next.set(lessonId, problem)
          else next.delete(lessonId)
          updateVideos({ problems: next })
        },
      })
    }
  }
  const connection = remote
  try {
    // One tab is enough, and two would send everything twice.
    if (!navigator.locks) await work()
    else await navigator.locks.request('dogear-videos', { ifAvailable: true }, (l) => l && work())
  } catch (error) {
    if (connection === remote) await explain(error)
  } finally {
    videosRunning = false
  }
}

/** Decides about one lesson's video, or leaves it to the setting for all videos again. */
export async function setVideoSync(lessonId: string, on: boolean | null) {
  await db.lessons.update(lessonId, { videoSync: { on, at: Date.now() } })
  void syncNow()
}

/** Ends a clash between this device's video and the one in Dropbox. */
export async function settleVideo(lessonId: string, which: 'mine' | 'theirs') {
  await chooseVideoFor(db, lessonId, which)
  void syncNow()
}

/** Two open tabs take turns. */
export async function syncNow() {
  clearTimeout(timer)
  if (!navigator.locks) return run()
  await navigator.locks.request('dogear-sync', run)
}

async function forget() {
  remote = null
  knownVersion = ''
  knownPictures = ''
  knownCuts = ''
  await db.meta.delete('dropbox')
  videoStatus.set(NO_VIDEOS)
  update({ connected: false })
}

/** The address where the person allows access. The secret is kept until the code comes back. */
export async function connectUrl(): Promise<string> {
  let verifier = await read<string>('dropboxVerifier')
  if (!verifier) {
    verifier = createVerifier()
    await db.meta.put({ key: 'dropboxVerifier', value: verifier })
  }
  return authorizeUrl(APP_KEY, verifier)
}

export async function connect(code: string) {
  const token = await redeemCode(APP_KEY, (await read<string>('dropboxVerifier')) ?? '', code)
  await db.meta.put({ key: 'dropbox', value: token })
  await db.meta.delete('dropboxVerifier')
  remote = new DropboxRemote(APP_KEY, token)
  unsent = true
  unsentPictures = true
  unsentCuts = true
  update({ connected: true, error: '' })
  await syncNow()
}

export async function disconnect() {
  const connection = remote
  await forget()
  update({ error: '', syncedAt: 0 })
  // Forgetting the token is what counts here. Telling Dropbox is a courtesy.
  await connection?.revoke().catch(() => {})
}

const WATCHED = /\/(lessons|terms|sentences|activity|tombstones|videos)\//

export async function startSync() {
  if (!APP_KEY) return
  Dexie.on('storagemutated', (parts: Record<string, unknown>) => {
    if (!remote) return
    const changed = Object.keys(parts)
    const pictures = changed.some((part) => part.includes('/pictures/'))
    const others = changed.some((part) => WATCHED.test(part))
    const cuts = changed.some((part) => part.includes('/cuts/'))
    if (!pictures && !cuts && !others) return
    unsentCuts ||= cuts
    unsentPictures ||= pictures
    unsent ||= others
    clearTimeout(timer)
    timer = setTimeout(syncNow, SETTLE)
  })
  document.addEventListener('visibilitychange', () => {
    // Leaving is the last chance to send, and coming back the first to receive.
    if (!document.hidden || unsent || unsentPictures || unsentCuts) void syncNow()
  })
  window.addEventListener('online', () => void syncNow())
  setInterval(() => !document.hidden && void syncNow(), CHECK_EVERY)

  const token = await read<string>('dropbox')
  if (!token) return
  remote = new DropboxRemote(APP_KEY, token)
  update({ connected: true, syncedAt: (await read<number>('syncedAt')) ?? 0 })
  await syncNow()
}
