// Updating the Windows and Android apps from inside. The apps themselves find, download and check
// the newer version, outside the page. Nothing is downloaded or installed until it's asked for.
import { App } from '@capacitor/app'
import { registerPlugin } from '@capacitor/core'
import { useSyncExternalStore } from 'react'
import { isNative } from './platform'
import { createStore, getSettings } from './store'

type Problem = 'unreachable' | 'damaged' | 'space' | 'refused' | 'cancelled'
type Answer = { problem?: Problem }
/** Without a version, this one is the latest. */
type Found = Answer & { version?: string; size?: number; changelog?: unknown }

interface Updater {
  /** The version that is running. Null when it can't be updated from here. */
  current(): Promise<string | null>
  check(): Promise<Found | null>
  download(onProgress: (received: number) => void): Promise<Answer>
  cancel(): Promise<unknown>
  /** This closes Dogear when it works. Android asks the person to confirm first. */
  install(): Promise<Answer>
}

interface UpdatesPlugin {
  current(): Promise<{ version: string }>
  check(): Promise<Found>
  download(): Promise<Answer>
  cancel(): Promise<void>
  install(): Promise<Answer>
  addListener(
    name: 'progress',
    listener: (progress: { received: number }) => void,
  ): Promise<{ remove(): Promise<void> }>
}

function findUpdater(): Updater | null {
  if (isNative) {
    const plugin = registerPlugin<UpdatesPlugin>('Updates')
    return {
      current: async () => (await plugin.current()).version,
      check: () => plugin.check(),
      async download(onProgress) {
        const listener = await plugin.addListener('progress', (p) => onProgress(p.received))
        try {
          return await plugin.download()
        } finally {
          void listener.remove()
        }
      },
      cancel: () => plugin.cancel(),
      install: () => plugin.install(),
    }
  }
  return (window as { dogearUpdates?: Updater }).dogearUpdates ?? null
}

const updater = findUpdater()

export interface Changes {
  version: string
  changes: string[]
}

export interface Updates {
  /** Empty when Dogear can't be updated from here, as in a browser. */
  current: string
  checking: boolean
  offer: { version: string; size: number; news: Changes[] } | null
  /** `installing` lasts until Dogear closes, or until the person says no to Android. */
  stage: 'offered' | 'downloading' | 'ready' | 'installing'
  received: number
}

const store = createStore<Updates>({
  current: '',
  checking: false,
  offer: null,
  stage: 'offered',
  received: 0,
})
const update = (change: Partial<Updates>) => store.set({ ...store.get(), ...change })
export const useUpdates = () => useSyncExternalStore(store.subscribe, store.get)

const MESSAGES: Record<Problem, string> = {
  unreachable: "The new version can't be reached right now.",
  damaged: "The download didn't arrive in one piece. Try again.",
  space: "There isn't enough free space on this device.",
  refused: "The update couldn't be opened. You can download it from Dogear's page instead.",
  cancelled: 'The download was cancelled.',
}

/** What the versions after this one brought, newest first. The list comes from the internet. */
export function newSince(current: string, changelog: unknown): Changes[] {
  if (!Array.isArray(changelog)) return []
  const sound = changelog.filter(
    (entry): entry is Changes =>
      typeof entry?.version === 'string' &&
      Array.isArray(entry.changes) &&
      entry.changes.every((change: unknown) => typeof change === 'string'),
  )
  const own = sound.findIndex((entry) => entry.version === current)
  return own < 0 ? sound : sound.slice(0, own)
}

const RECHECK = 12 * 60 * 60_000
let checkedAt = 0

/** Whether there is a newer version. Fails when the releases can't be reached. */
export async function checkForUpdates(): Promise<boolean> {
  const { stage, checking } = store.get()
  if (!updater || checking || stage === 'downloading' || stage === 'installing') {
    return store.get().offer !== null
  }
  checkedAt = Date.now()
  update({ checking: true })
  try {
    const found = (await updater.check()) ?? {}
    if (found.problem) throw new Error(MESSAGES[found.problem])
    const { version, size = 0, changelog } = found
    const same = version === store.get().offer?.version
    update({
      offer: version ? { version, size, news: newSince(store.get().current, changelog) } : null,
      ...(!same && { stage: 'offered' as const }),
    })
    return version !== undefined
  } finally {
    update({ checking: false })
  }
}

export async function startUpdates() {
  const current = await updater?.current().catch(() => null)
  if (!current) return
  update({ current })
  const look = () => {
    if (document.hidden || !getSettings().findUpdates || Date.now() - checkedAt < RECHECK) return
    // Being offline is normal, and there is a button to try again.
    checkForUpdates().catch(() => {})
  }
  look()
  // Phones keep an app open for days.
  document.addEventListener('visibilitychange', look)
}

export async function downloadUpdate() {
  if (!updater || store.get().stage !== 'offered') return
  update({ stage: 'downloading', received: 0 })
  let ready = false
  try {
    const { problem } = await updater.download((received) => update({ received }))
    ready = !problem
    if (problem && problem !== 'cancelled') throw new Error(MESSAGES[problem])
  } finally {
    update({ stage: ready ? 'ready' : 'offered' })
  }
}

export const cancelUpdate = () => void updater?.cancel()

/** How long an installation can take with nothing of Android's on the screen. */
const STUCK = 45_000

/**
 * Calls back once when Android seems to have forgotten the installation. Its questions, and those
 * of Play Protect, pause Dogear, so only the time in front counts. Play Protect can fail to show its
 * question about an app it hasn't seen before, and then never answers. A second try gets past that.
 */
async function whenStuck(callback: () => void): Promise<() => void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const pause = () => clearTimeout(timer)
  const resume = () => {
    pause()
    timer = setTimeout(() => {
      stop()
      callback()
    }, STUCK)
  }
  const listeners = await Promise.all([
    App.addListener('pause', pause),
    App.addListener('resume', resume),
  ])
  const stop = () => {
    pause()
    for (const listener of listeners) void listener.remove()
  }
  resume()
  return stop
}

let attempts = 0

/**
 * On Android this can be asked again while it seems stuck, which starts over. Dogear does that once
 * by itself.
 */
export async function installUpdate(again = false): Promise<void> {
  const { stage } = store.get()
  if (!updater || (stage !== 'ready' && !(isNative && stage === 'installing'))) return
  const attempt = ++attempts
  update({ stage: 'installing' })
  let retry: Promise<void> | undefined
  const stop =
    isNative && !again
      ? await whenStuck(() => {
          if (attempt === attempts) retry = installUpdate(true)
        })
      : undefined
  const { problem } = await updater.install().finally(stop)
  if (retry) return retry
  if (!problem || attempt !== attempts) return
  update({ stage: problem === 'damaged' ? 'offered' : 'ready' })
  if (problem !== 'cancelled') throw new Error(MESSAGES[problem])
}
