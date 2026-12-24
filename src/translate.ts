import { hasDeepL, translateWithDeepL } from './deepl'
import { translate as translateFree } from './lib/dictionary'

/** Uses DeepL when the person added a key, and MyMemory otherwise. */
export async function translate(text: string, from: string, to: string): Promise<string> {
  const translated = hasDeepL() ? await translateWithDeepL(text, from, to) : null
  return translated ?? translateFree(text, from, to)
}
