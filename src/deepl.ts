// Translating with the person's own DeepL key. The key is kept and used by the Windows and
// Android apps themselves, outside the page. This code hands it over once and never sees it again.
import { registerPlugin } from '@capacitor/core'
import { useSyncExternalStore } from 'react'
import { isNative } from './platform'
import { createStore } from './store'

type Problem = 'key' | 'limit' | 'busy' | 'language' | 'unreachable' | 'storage'
type Answer = { text?: string; problem?: Problem }
interface Keeper {
  saved(): Promise<boolean>
  /** Tries the key out, and keeps it unless DeepL refuses it. */
  save(key: string): Promise<Answer>
  remove(): Promise<unknown>
  translate(what: { text: string; from: string; to: string }): Promise<Answer>
}

interface DeepLPlugin {
  saved(): Promise<{ saved: boolean }>
  save(options: { key: string }): Promise<Answer>
  remove(): Promise<void>
  translate(what: { text: string; from: string; to: string }): Promise<Answer>
}

function findKeeper(): Keeper | null {
  if (isNative) {
    const plugin = registerPlugin<DeepLPlugin>('DeepL')
    return {
      saved: async () => (await plugin.saved()).saved,
      save: (key) => plugin.save({ key }),
      remove: () => plugin.remove(),
      translate: (what) => plugin.translate(what),
    }
  }
  return (window as { dogearDeepL?: Keeper }).dogearDeepL ?? null
}

const keeper = findKeeper()

/** False in a browser. DeepL refuses web pages, and a page has nowhere safe to keep a key. */
export const canUseDeepL = keeper !== null

const saved = createStore(false)
export const useDeepL = () => useSyncExternalStore(saved.subscribe, saved.get)
export const hasDeepL = saved.get

export async function startDeepL() {
  saved.set((await keeper?.saved().catch(() => false)) === true)
}

const MESSAGES: Record<Problem, string> = {
  key: "DeepL didn't accept this key. Check it in your DeepL account.",
  limit: "Your DeepL account's characters are used up for now.",
  busy: 'DeepL is busy. Try again in a moment.',
  language: "DeepL can't translate this language.",
  unreachable: "DeepL can't be reached right now.",
  storage: "This device can't keep the key safe, so it wasn't saved.",
}

/** Resolves to false when the key was kept but couldn't be tried out. */
export async function saveDeepLKey(key: string): Promise<boolean> {
  if (!keeper) return false
  const { problem } = await keeper.save(key)
  if (problem === 'key' || problem === 'storage') throw new Error(MESSAGES[problem])
  saved.set(true)
  return !problem
}

export async function removeDeepLKey() {
  await keeper?.remove()
  await startDeepL()
}

const TARGETS: Record<string, string> = { en: 'EN-US', pt: 'PT-BR', zh: 'ZH-HANS' }

/** Null when DeepL doesn't know one of the languages. */
export async function translateWithDeepL(
  text: string,
  from: string,
  to: string,
): Promise<string | null> {
  const what = { text, from: from.toUpperCase(), to: TARGETS[to] ?? to.toUpperCase() }
  const { text: translated, problem = 'unreachable' } = (await keeper?.translate(what)) ?? {}
  if (translated !== undefined) return translated
  if (problem === 'language') return null
  throw new Error(MESSAGES[problem])
}
