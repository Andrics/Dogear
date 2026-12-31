import { language } from './languages.ts'
import type { Ruby, Word } from './morphemes.ts'
import { joinQuotes } from './quotes.ts'

export interface Token {
  text: string
  /** Lookup form of a word, or null for spaces, punctuation and numbers. */
  norm: string | null
  /** Kana above the kanji, for Japanese that was split by the downloaded splitter. */
  ruby?: Ruby[]
  romaji?: string
  /** The correction that made this word, see `cuts.ts`. */
  cut?: string
}

export interface Sentence {
  /** Position in the whole lesson. */
  index: number
  text: string
  tokens: Token[]
  words: number
}

export interface Paragraph {
  /** Position in the whole lesson. */
  index: number
  sentences: Sentence[]
}

/** How much there is to say in a paragraph, whether its language has spaces or not. */
export const sizeOf = ({ sentences }: Paragraph) =>
  sentences.reduce((n, { text }) => n + text.replace(/\s/g, '').length, 0)

export interface Page {
  paragraphs: Paragraph[]
  /** Index of the first sentence, and one past the last. */
  start: number
  end: number
  words: number
}

const segmenters = new Map<string, Intl.Segmenter>()

function segmenter(lang: string, granularity: 'word' | 'sentence') {
  const key = `${lang}/${granularity}`
  let found = segmenters.get(key)
  if (!found) {
    found = new Intl.Segmenter(lang, { granularity })
    segmenters.set(key, found)
  }
  return found
}

/** The form under which a word is stored, so that "Perro" and "perro" are one word. */
export function normalizeWord(word: string, lang: string): string {
  return word
    .normalize('NFC')
    .replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, '')
    .replace(/[’ʼ＇]/g, "'")
    .toLocaleLowerCase(lang)
}

// Marks that texts for learners add and dictionaries leave out: vowel points, stress, length.
const MARKS: Record<string, RegExp> = {
  ar: /[\u0640\u064B-\u0652\u0670]/g,
  fa: /[\u0640\u064B-\u0652\u0670]/g,
  he: /[\u0591-\u05C7]/g,
  ru: /[\u0300\u0301]/g,
  uk: /[\u0300\u0301]/g,
  la: /[\u0304\u0306\u0308]/g,
}

/** The form under which downloaded dictionaries list a word. */
export function dictionaryKey(word: string, lang: string): string {
  const marks = MARKS[lang]
  const plain = marks ? word.normalize('NFD').replace(marks, '') : word
  return normalizeWord(plain, lang).replace(/\s+/g, ' ').trim()
}

// "l'homme" is an article and a noun, and a learner meets them as two words.
const ELISION: Record<string, RegExp> = {
  fr: /^(?:[cdjlmnst]|qu|jusqu|lorsqu|puisqu)['’](?=\p{L})/iu,
  it: /^\p{L}+['’](?=\p{L})/u,
  ca: /^(?:[dlmnst])['’](?=\p{L})/iu,
}

/**
 * Sentences whose words were found before: Japanese that was split properly, which takes too long
 * to do on the spot, and lessons that keep the words they had.
 */
const prepared = new Map<string, Token[]>()
const MOST_PREPARED = 5000
const preparedKey = (text: string, lang: string) => `${lang}|${text}`

export function remember(sentences: [text: string, tokens: Token[]][], lang = 'ja') {
  if (prepared.size + sentences.length > MOST_PREPARED) prepared.clear()
  for (const [text, tokens] of sentences) prepared.set(preparedKey(text, lang), tokens)
}

export const forgetPrepared = () => prepared.clear()

/** Tokens from words that were found before. */
export function tokensOf(words: Word[], lang: string): Token[] {
  const tokens: Token[] = []
  for (const word of words) {
    const last = tokens.at(-1)
    if (/\p{L}/u.test(word.text)) tokens.push({ ...word, norm: normalizeWord(word.text, lang) })
    else if (last && last.norm === null) last.text += word.text
    else tokens.push({ text: word.text, norm: null })
  }
  return tokens
}

type Correct = (tokens: Token[], text: string, lang: string) => Token[]
let correct: Correct = (tokens) => tokens
/** Set by `cuts.ts`, which needs this file itself. */
export const correctWith = (corrections: Correct) => {
  correct = corrections
}

/** The words of a sentence, with what the person corrected about them. */
export function tokenize(text: string, lang: string): Token[] {
  const found = prepared.get(preparedKey(text, lang)) ?? roughTokens(text, lang)
  return correct(found, text, lang)
}

/** Words as the browser finds them, whatever was downloaded. */
export const roughWords = (text: string, lang: string) =>
  roughTokens(text, lang).flatMap((t) => (t.norm ? [t.norm] : []))

/** The same everywhere, unlike `tokenize`, which depends on downloads and corrections. */
export function roughTokens(text: string, lang: string): Token[] {
  const tokens: Token[] = []
  const push = (part: string) => {
    tokens.push({ text: part, norm: /\p{L}/u.test(part) ? normalizeWord(part, lang) : null })
  }
  for (const { segment, isWordLike } of segmenter(lang, 'word').segment(text)) {
    if (!isWordLike) {
      const last = tokens.at(-1)
      if (last && last.norm === null) last.text += segment
      else tokens.push({ text: segment, norm: null })
      continue
    }
    const elided = ELISION[lang]?.exec(segment)
    if (elided) {
      push(elided[0])
      push(segment.slice(elided[0].length))
    } else {
      push(segment)
    }
  }
  return tokens
}

/** The words of a piece of text in their stored form. */
export function wordsOf(text: string, lang: string): string[] {
  return tokenize(text, lang).flatMap((t) => (t.norm ? [t.norm] : []))
}

// A sentence never ends right after one of these.
const ABBREVIATION =
  /(?:^|[\s(«"“])(?:sr|sra|srta|dr|dra|mr|mrs|ms|prof|st|mme|mlle|z\.\s?b|bzw|usw|nr|sig|ing|vs)\.\s*$/iu

function splitSentences(paragraph: string, lang: string): string[] {
  const out: string[] = []
  for (const { segment } of segmenter(lang, 'sentence').segment(paragraph)) {
    const last = out.at(-1)
    if (last !== undefined && (ABBREVIATION.test(last) || !/[\p{L}\p{N}]/u.test(segment))) {
      out[out.length - 1] = last + segment
    } else {
      out.push(segment)
    }
  }
  return lang === 'ja' ? joinQuotes(out) : out
}

export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

/** The sentences of a lesson, each once, exactly as `parseText` hands them to `tokenize`. */
export function sentencesOf(text: string, lang: string): string[] {
  return [
    ...new Set(
      cleanText(text)
        .split('\n')
        .flatMap((line) => splitSentences(line, lang)),
    ),
  ]
}

/** Splits lesson text into paragraphs, sentences and tokens. Each line is a paragraph. */
export function parseText(text: string, lang: string): Paragraph[] {
  let index = 0
  const paragraphs: Paragraph[] = []
  for (const line of cleanText(text).split('\n')) {
    if (!line) continue
    const sentences = splitSentences(line, lang).map((raw) => {
      const tokens = tokenize(raw, lang)
      return {
        index: index++,
        text: raw.trim(),
        tokens,
        words: tokens.reduce((n, t) => n + (t.norm ? 1 : 0), 0),
      }
    })
    paragraphs.push({ index: paragraphs.length, sentences })
  }
  return paragraphs
}

const ENDED = /[\p{Sentence_Terminal}…‥][\p{Pe}\p{Pf}\p{Pi}"'\s]*$/u

/**
 * Whether a sentence runs on into the next one. Text copied from a PDF or subtitles often
 * has a line break in the middle of a sentence, and each line is read as its own.
 */
export function runsOn(sentence: Sentence | undefined): boolean {
  return !!sentence && !ENDED.test(sentence.text)
}

/** Several sentences in a row as one. */
export function joinSentences(sentences: Sentence[], lang: string): Sentence {
  const [first, ...rest] = sentences as [Sentence, ...Sentence[]]
  return rest.reduce((whole, next) => {
    const spaced = language(lang).unspaced || /\s$/.test(whole.tokens.at(-1)?.text ?? '')
    const gap = spaced ? [] : [{ text: ' ', norm: null }]
    return {
      index: whole.index,
      text: `${whole.text}${language(lang).unspaced ? '' : ' '}${next.text}`,
      tokens: [...whole.tokens, ...gap, ...next.tokens],
      words: whole.words + next.words,
    }
  }, first)
}

/**
 * Groups sentences into pages of about `target` words. Sentences are never split, and one
 * that was spread over several lines is kept together unless that would empty half a page.
 */
export function paginate(paragraphs: Paragraph[], target = 160): Page[] {
  const all = paragraphs.flatMap((p) =>
    p.sentences.map((sentence) => ({ paragraph: p.index, sentence })),
  )
  const pages: Page[] = []
  let start = 0
  while (start < all.length) {
    let end = start
    let words = 0
    /** The last place where a sentence really ends, with enough on the page before it. */
    let good = 0
    for (let next = all[end]; next; next = all[end]) {
      if (words > 0 && words + next.sentence.words > target) break
      words += next.sentence.words
      end++
      if (words >= target / 2 && !runsOn(next.sentence)) good = end
    }
    if (end < all.length && good > 0) end = good

    const page: Page = { paragraphs: [], start, end, words: 0 }
    for (const { paragraph, sentence } of all.slice(start, end)) {
      let open = page.paragraphs.at(-1)
      if (open?.index !== paragraph) {
        open = { index: paragraph, sentences: [] }
        page.paragraphs.push(open)
      }
      open.sentences.push(sentence)
      page.words += sentence.words
    }
    pages.push(page)
    start = end
  }
  return pages
}

export function pageOf(pages: Page[], sentence: number): number {
  const found = pages.findIndex((p) => sentence < p.end)
  return found === -1 ? Math.max(0, pages.length - 1) : found
}

/** Phrases by their first word, or something that finds them in its own way. */
export type Phrases<T> = Map<string, T[]> | { find: (tokens: Token[]) => PhraseMatch<T>[] }

export interface PhraseMatch<T> {
  /** Token range, end exclusive. */
  start: number
  end: number
  phrase: T
}

/**
 * Finds saved phrases in a sentence. At each word the longest phrase wins, and
 * matches never overlap. Only spaces, hyphens and apostrophes may sit between the words.
 */
export function findPhrases<T extends { parts: string[] }>(
  tokens: Token[],
  phrases: Phrases<T>,
): PhraseMatch<T>[] {
  if (!(phrases instanceof Map)) return phrases.find(tokens)
  if (phrases.size === 0) return []
  const matches: PhraseMatch<T>[] = []
  let i = 0
  while (i < tokens.length) {
    const norm = tokens[i]?.norm
    let best: PhraseMatch<T> | null = null
    for (const phrase of (norm && phrases.get(norm)) || []) {
      const end = matchAt(tokens, i, phrase.parts)
      if (end !== null && (!best || end > best.end)) best = { start: i, end, phrase }
    }
    if (best) {
      matches.push(best)
      i = best.end
    } else {
      i++
    }
  }
  return matches
}

function matchAt(tokens: Token[], start: number, parts: string[]): number | null {
  let i = start
  for (let p = 0; p < parts.length; p++) {
    if (p > 0) {
      while (tokens[i] && tokens[i]?.norm === null) {
        if (!/^[\s\-'’‐·]*$/.test(tokens[i]?.text ?? '')) return null
        i++
      }
    }
    if (tokens[i]?.norm !== parts[p]) return null
    i++
  }
  return i
}

/** Joins the words of a phrase the way the language writes them. */
export function joinWords(parts: string[], lang: string): string {
  return language(lang).unspaced ? parts.join('') : parts.join(' ').replace(/' /g, "'")
}
