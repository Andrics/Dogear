import { toast } from './components/Toast'
import { hasDeepL, translateWithDeepL } from './deepl'
import { translate as translateFree } from './lib/dictionary'
import { language } from './lib/languages'

/** Pairs of languages for which the person was told that DeepL doesn't have them. */
const told = new Set<string>()

/** Uses DeepL when the person added a key, and MyMemory otherwise. */
export async function translate(text: string, from: string, to: string): Promise<string> {
  if (!hasDeepL()) return translateFree(text, from, to)
  const translated = await translateWithDeepL(text, from, to)
  if (translated !== null) return translated
  const free = await translateFree(text, from, to)
  if (!told.has(`${from} ${to}`)) {
    told.add(`${from} ${to}`)
    toast(
      `DeepL can't translate ${language(from).name} into ${language(to).name}, so MyMemory did.`,
    )
  }
  return free
}
