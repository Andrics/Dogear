// The models that Dogear can listen with, and which of them suits a language and a device.
import parts from './data/models.json' with { type: 'json' }

export type ModelId = keyof typeof parts.models

export const MODEL_IDS = Object.keys(parts.models) as ModelId[]
export const NAMES: Record<ModelId, string> = {
  parakeet: 'Parakeet',
  turbo: 'Whisper Turbo',
  small: 'Whisper Small',
}

export const sizeOf = (id: ModelId) => parts.models[id].files.reduce((n, { size }) => n + size, 0)

/** The languages of the app that Parakeet was made for. It's by far the fastest. */
const PARAKEET = new Set('cs da nl en fi fr de el hu it pl pt ro ru es sv uk'.split(' '))

/** How much memory a device should have, in bytes. Others need it too. */
const NEEDS: Record<ModelId, number> = { parakeet: 5e9, turbo: 7e9, small: 3e9 }
export const fits = (id: ModelId, memory: number) => memory >= NEEDS[id]

/** What there is for a language, with the one to take first. */
export function modelsFor(lang: string, memory: number): ModelId[] {
  const good = PARAKEET.has(lang) ? 'parakeet' : 'turbo'
  return fits(good, memory) ? [good, 'small'] : ['small', good]
}

/** Whisper has its own code for Norwegian. */
export const codeFor = (lang: string) => (lang === 'nb' ? 'no' : lang)
