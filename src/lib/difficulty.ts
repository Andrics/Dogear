// Estimates how hard a text is to read, from how common its words are and how long its
// sentences are. `levels/build.ts` makes the word lists and `levels/check.ts` measures how well
// this works. It is an estimate of our own, and not an official level such as those of the CEFR.
import { language } from './languages.ts'
import { dictionaryKey, roughTokens, sentencesOf } from './text.ts'

export const DIFFICULTIES = [
  { level: 1, name: 'Beginner', about: 'Very common words in short sentences.' },
  { level: 2, name: 'Elementary', about: 'Mostly common words, as in a simple story.' },
  { level: 3, name: 'Intermediate', about: 'Longer sentences with some less common words.' },
  { level: 4, name: 'Upper intermediate', about: 'About as hard as most news articles.' },
  { level: 5, name: 'Advanced', about: 'Harder than most news, with many rare words.' },
] as const

export type Difficulty = (typeof DIFFICULTIES)[number]['level']

/** Why there is no level. */
export type NoLevel =
  /** We have no list of common words that can be trusted for it. */
  | 'language'
  /** A few sentences more or less would change the level. */
  | 'short'
  /** Without full stops nobody can tell how long the sentences are. */
  | 'sentences'

/** Languages whose words don't tell easy texts from hard ones in our checks, or without a list. */
const WITHOUT = new Set(['la', 'vi'])
export const hasLevels = (lang: string) => !WITHOUT.has(lang)

/** The most common words are in the first group. Words in none of them count as one further. */
export const GROUPS = [500, 1000, 2000, 4000, 8000]

export interface CommonWords {
  /** Which group a word is in, from 0. */
  groups: Map<string, number>
  /**
   * The same news articles in every language, so that a level means the same in each: the usual
   * rarity of their words and length of their sentences, each with how much it varies.
   */
  news: { rarity: [mean: number, spread: number]; length: [mean: number, spread: number] }
}

export function readCommonWords(file: string): CommonWords {
  const [head = '', ...lines] = file.trimEnd().split('\n')
  const [a, b, c, d] = head.split(' ').map(Number) as [number, number, number, number]
  const groups = new Map<string, number>()
  for (const [group, line] of lines.entries()) {
    for (const word of line.split(' ')) if (word) groups.set(word, group)
  }
  return { groups, news: { rarity: [a, b], length: [c, d] } }
}

/** How a word is written in the lists, which don't agree on letters such as ß. */
export const commonKey = (word: string, lang: string) =>
  dictionaryKey(word, lang).replace(/ß/g, 'ss').replace(/ς/g, 'σ')

/** Languages where the lists cut words into other pieces than the browser does. */
const IN_PIECES = new Set(['ja', 'ko', 'zh'])

/** The group of a word, or that of the rarest piece when it can be put together from others. */
function groupOf(key: string, lang: string, groups: Map<string, number>): number {
  const found = groups.get(key)
  if (found !== undefined || !IN_PIECES.has(lang)) return found ?? GROUPS.length
  // Endings and particles, which the list for Japanese leaves out.
  if (lang === 'ja' && /^\p{Script=Hiragana}{1,2}$/u.test(key)) return 0
  const letters = [...key]
  const best = [0]
  for (let end = 1; end <= letters.length; end++) {
    let least = GROUPS.length
    for (let start = 0; start < end; start++) {
      const piece = groups.get(letters.slice(start, end).join(''))
      if (piece !== undefined) least = Math.min(least, Math.max(best[start] as number, piece))
    }
    best.push(least)
  }
  return best.at(-1) as number
}

/** Of a long book only this many letters are read, since all of it would take a phone a while. */
const MOST_LETTERS = 40_000
const FEWEST_WORDS = 60

const ENDED = /[\p{Sentence_Terminal}…‥:：][\p{Pe}\p{Pf}\p{Pi}"'\s]*$/u

/** Subtitles are cut to fit the screen, so their sentences go on over several lines. */
function joinCaptions(text: string, lang: string): string {
  const space = language(lang).unspaced ? '' : ' '
  let out = ''
  for (const line of text.split('\n')) out += (out && (ENDED.test(out) ? '\n' : space)) + line
  return out
}

/** Paragraphs from all over the text, since a book can start with a page about its rights. */
function sample(text: string): string {
  const step = Math.ceil(text.length / MOST_LETTERS)
  if (step < 2) return text
  const lines = text.split('\n').filter((line) => line.trim())
  return lines.filter((_, i) => i % step === 0).join('\n')
}

export interface Reading {
  /** From 0, when every word is among the most common ones, to 1. */
  rarity: number
  /** Words in a sentence, as a logarithm. */
  length: number
}

export function readingOf(
  text: string,
  lang: string,
  { groups }: Pick<CommonWords, 'groups'>,
  captions = false,
): Reading | NoLevel {
  let words = 0
  let sentences = 0
  let counted = 0
  let rarity = 0
  for (const sentence of sentencesOf(sample(captions ? joinCaptions(text, lang) : text), lang)) {
    let inside = 0
    for (const { text: written, norm } of roughTokens(sentence, lang)) {
      if (!norm) continue
      inside++
      // Half of an elision, such as the l' of l'homme.
      const group = norm.endsWith("'") ? 0 : groupOf(commonKey(norm, lang), lang, groups)
      // Names aren't words to learn. In German every noun has a capital.
      const isName = lang !== 'de' && inside > 1 && /^\p{Lu}/u.test(written)
      if (group === GROUPS.length && isName) continue
      counted++
      rarity += group / GROUPS.length
    }
    if (inside > 0) sentences++
    words += inside
  }
  if (counted < FEWEST_WORDS) return 'short'
  const length = words / sentences
  if (length > 60) return 'sentences'
  return { rarity: rarity / counted, length: Math.log(Math.max(3, length)) }
}

// Found with English texts of a known level, see `levels/check.ts`.
const NEWS = 3.7
const PER_RARITY = 0.3
const PER_LENGTH = 0.5
const STARTS = [1.2, 2.1, 3.2, 4.2]

/** Where a text falls between the easiest and the hardest. */
export function scoreOf({ rarity, length }: Reading, { news }: CommonWords): number {
  const above = (value: number, [mean, spread]: [number, number]) => (value - mean) / spread
  return NEWS + PER_RARITY * above(rarity, news.rarity) + PER_LENGTH * above(length, news.length)
}

export const levelFor = (score: number) =>
  (1 + STARTS.filter((start) => score >= start).length) as Difficulty

export function difficultyOf(
  text: string,
  lang: string,
  common: CommonWords,
  captions = false,
): Difficulty | NoLevel {
  const reading = readingOf(text, lang, common, captions)
  return typeof reading === 'string' ? reading : levelFor(scoreOf(reading, common))
}
