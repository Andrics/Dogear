// The part of listening that needs more than a page can do: getting a model and running it.
// Only the Windows and Android apps have it.
import { Capacitor, registerPlugin } from '@capacitor/core'
import { isNative } from '../platform'
import type { Engine, Heard } from './listen'
import type { ModelId } from './models'

export type Problem = 'damaged' | 'space' | 'unreachable' | 'memory' | 'failed' | 'cancelled'
export interface Progress {
  received: number
  total: number
}
export interface Info {
  /** The models that are on this device. */
  models: ModelId[]
  /** All of the memory of this device, in bytes. */
  memory: number
}

type Sound = Uint8Array | Int16Array | string | null
interface Answers {
  info: Info
  download: object
  cancel: object
  remove: object
  start: object
  voice: { found: [number, number][] }
  hear: { heard: Heard }
  stop: object
}
type Answer<A extends keyof Answers> = Partial<Answers[A]> & { problem?: Problem; detail?: string }

interface Bridge {
  run<A extends keyof Answers>(
    action: A,
    what: object,
    onProgress?: (progress: Progress) => void,
  ): Promise<Answer<A>>
}

type Plugin = { [A in keyof Answers]: (what: object) => Promise<Answer<A>> } & {
  addListener(
    name: 'progress',
    listener: (progress: Progress) => void,
  ): Promise<{ remove(): Promise<void> }>
}

function findBridge(): Bridge | null {
  if (!isNative) return (window as { dogearListening?: Bridge }).dogearListening ?? null
  if (!Capacitor.isPluginAvailable('Listening')) return null
  const plugin = registerPlugin<Plugin>('Listening')
  return {
    async run(action, what, onProgress) {
      const listener = onProgress && (await plugin.addListener('progress', onProgress))
      try {
        return await plugin[action](what)
      } finally {
        void listener?.remove()
      }
    },
  }
}

const bridge = findBridge()
export const canListen = bridge !== null

const MESSAGES: Record<Problem, string> = {
  damaged: "The download didn't arrive the way it should be, so it won't be used. Try again.",
  space: "There isn't enough free space on this device.",
  unreachable: 'The download stopped. Check your internet connection, and try again to go on.',
  memory:
    'Listening stopped, probably because this device ran out of memory. Close other apps, or choose the smaller download.',
  failed: "This didn't work on this device.",
  cancelled: 'Cancelled.',
}

export class ListeningError extends Error {
  readonly problem: Problem
  readonly detail: string
  constructor(problem: Problem, detail = '') {
    super(MESSAGES[problem] ?? MESSAGES.failed)
    this.problem = problem
    this.detail = detail
  }
}

export async function ask<A extends keyof Answers>(
  action: A,
  what: object = {},
  onProgress?: (progress: Progress) => void,
): Promise<Answers[A]> {
  if (!bridge) throw new ListeningError('failed', 'Only in the apps')
  const { problem, detail, ...answer } = await bridge.run(action, what, onProgress)
  if (problem) throw new ListeningError(problem, detail)
  return answer as Answers[A]
}

/** Android can only be handed text. */
function packed(sound: Int16Array | null): Sound {
  if (!sound || !isNative) return sound
  const bytes = new Uint8Array(sound.buffer, sound.byteOffset, sound.byteLength)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(text)
}

export const engine: Engine = {
  voice: async (sound) => (await ask('voice', { sound: packed(sound) })).found,
  hear: async (sound) => (await ask('hear', { sound: packed(sound) })).heard,
}
