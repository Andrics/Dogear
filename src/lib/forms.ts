// Which forms belong to one word, so that "go" and "went" can be counted once. Only forms of the
// same word count as one: "teacher" isn't a form of "teach".
import { blockFor } from './dictfile.ts'
import { dictionaryKey } from './text.ts'

/** The word that a form belongs to. Words that aren't in a list stand for themselves. */
export type StoredForm = string

/**
 * How the forms of a language are put together: with a downloaded list, with the Japanese word
 * splitter, not at all because its words have no forms, or not at all because it would go wrong.
 */
export type Grouping = 'list' | 'splitter' | 'formless' | 'unsure'

// `dictionaries/measure.ts` compares each language with texts that were analysed by hand. The
// lists of these count far too many words: Arabic and Hebrew write "and", "the" and "in" onto the
// next word, and Korean its particles. The list for Latin may not be shared freely.
const UNSURE = new Set(['ar', 'he', 'ko', 'la'])
const FORMLESS = new Set(['zh', 'vi'])

export function groupingOf(lang: string): Grouping {
  if (lang === 'ja') return 'splitter'
  if (FORMLESS.has(lang)) return 'formless'
  return UNSURE.has(lang) ? 'unsure' : 'list'
}

/** Finds the word that each form belongs to. Every block of the list is only read once. */
export async function basesOf(
  words: Iterable<string>,
  lang: string,
  firstKeys: string[],
  readBlock: (n: number) => Promise<Map<string, StoredForm[]> | undefined>,
): Promise<Map<string, string>> {
  const bases = new Map<string, string>()
  const wanted = new Map<number, [word: string, key: string][]>()
  for (const word of words) {
    const key = dictionaryKey(word, lang)
    bases.set(word, key)
    const n = blockFor(key, firstKeys)
    if (n >= 0) wanted.set(n, [...(wanted.get(n) ?? []), [word, key]])
  }
  for (const [n, asked] of wanted) {
    const block = await readBlock(n)
    for (const [word, key] of asked) {
      const base = block?.get(key)?.[0]
      if (base) bases.set(word, base)
    }
  }
  return bases
}

/** How many different words there are when all forms of one count once. */
export const countBases = (words: string[], bases: ReadonlyMap<string, string>) =>
  new Set(words.map((word) => bases.get(word) ?? word)).size
