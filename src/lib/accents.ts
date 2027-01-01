// Japanese pitch accents. A word is said low or high beat by beat, and its accent is the beat
// after which the pitch falls: はし falls after し (2) as a bridge, after は (1) as chopsticks.
// 0 means that it doesn't fall. `dictionaries/accents.ts` makes the download with them.
import type { Entry } from './dictionary.ts'
import { hasKanji, toHiragana } from './morphemes.ts'

/** A reading, then the accents it can have, the usual one first. Empty when it's the key itself. */
export type StoredAccent = [reading: string, ...accents: number[]]
/** Comes before a word whose accent was worked out, which older versions of the app don't ask for. */
export const LIKELY = '?'
export type ReadAccents = (key: string) => Promise<StoredAccent[] | undefined>

export interface Accent {
  kana: string
  accents: number[]
  /** Worked out from similar words, so it may be wrong. */
  likely?: true
}

/** A small ゃ is said together with the kana before it. ー, っ and ん have a beat of their own. */
export const beats = (kana: string): string[] =>
  kana.match(/.[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]*/gu) ?? []

/** Whether a beat, counted from 1, is high. */
export const isHigh = (beat: number, accent: number) =>
  accent === 1 ? beat === 1 : beat > 1 && (accent === 0 || beat <= accent)

export function fallInWords(kana: string, accent: number): string {
  if (accent === 0) return 'flat, without a fall'
  const all = beats(kana)
  const last = all[accent - 1] ?? ''
  return accent === all.length ? `falls after the word, on what follows` : `falls after ${last}`
}

/** Finds how the word of a dictionary entry is said, for each of its readings. */
export async function accentsOf(
  { word, reading }: Pick<Entry, 'word' | 'reading'>,
  read: ReadAccents,
): Promise<Accent[]> {
  // A word that is usually written in kana has its kanji as the reading.
  const [key, spoken] =
    reading && !hasKanji(word) && hasKanji(reading) ? [reading, word] : [word, reading]
  const at = async (key: string, readings: string[] | null) => {
    const listed = (await read(key)) ?? []
    const likely = (await read(LIKELY + key)) ?? []
    const known: Accent[] = [
      ...listed.map(([kana, ...accents]) => ({ kana: kana || key, accents })),
      ...likely.map(([kana, ...accents]) => ({ kana, accents, likely: true as const })),
    ]
    if (!readings) return known
    return readings.flatMap((kana) => {
      const same = known.find((k) => toHiragana(k.kana) === toHiragana(kana))
      return same ? [{ ...same, kana }] : []
    })
  }
  const found = await at(key, spoken ? spoken.split('、') : null)
  return found.length > 0 || key === word ? found : at(word, null)
}
