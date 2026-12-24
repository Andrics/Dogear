import { language } from './languages.ts'

export interface Token {
  text: string
  /** Lookup form of a word, or null for spaces, punctuation and numbers. */
  norm: string | null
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

export function tokenize(text: string, lang: string): Token[] {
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
  return out
}

export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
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

/** Groups sentences into pages of about `target` words. Sentences are never split. */
export function paginate(paragraphs: Paragraph[], target = 160): Page[] {
  const pages: Page[] = []
  let page: Page | null = null
  for (const paragraph of paragraphs) {
    let open: Paragraph | null = null
    for (const sentence of paragraph.sentences) {
      if (page && page.words > 0 && page.words + sentence.words > target) {
        page = null
        open = null
      }
      if (!page) {
        page = { paragraphs: [], start: sentence.index, end: sentence.index, words: 0 }
        pages.push(page)
      }
      if (!open) {
        open = { index: paragraph.index, sentences: [] }
        page.paragraphs.push(open)
      }
      open.sentences.push(sentence)
      page.end = sentence.index + 1
      page.words += sentence.words
    }
  }
  return pages
}

export function pageOf(pages: Page[], sentence: number): number {
  const found = pages.findIndex((p) => sentence < p.end)
  return found === -1 ? Math.max(0, pages.length - 1) : found
}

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
  phrases: Map<string, T[]>,
): PhraseMatch<T>[] {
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
