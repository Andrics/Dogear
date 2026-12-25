import type { Lesson } from '../db'
import type { Imported } from './importers'
import { IGNORED, KNOWN, type Term } from './terms'
import { cleanText, parseText } from './text'

/** What the library shows about a text. It depends on how the text is split into words. */
export function measure(text: string, lang: string): Pick<Lesson, 'vocab' | 'words'> {
  const vocab = new Set<string>()
  let words = 0
  for (const { sentences } of parseText(text, lang)) {
    for (const sentence of sentences) {
      words += sentence.words
      for (const token of sentence.tokens) if (token.norm) vocab.add(token.norm)
    }
  }
  return { vocab: [...vocab], words }
}

export function buildLesson(
  source: Imported & { translations?: string[] },
  lang: string,
  extra: Partial<Lesson> = {},
  now = Date.now(),
): Lesson {
  const text = cleanText(source.text)
  const vocab = new Set<string>()
  let words = 0
  let sentences = 0
  const paragraphs = parseText(text, lang)
  for (const paragraph of paragraphs) {
    for (const sentence of paragraph.sentences) {
      sentences++
      words += sentence.words
      for (const token of sentence.tokens) if (token.norm) vocab.add(token.norm)
    }
  }
  return {
    id: crypto.randomUUID(),
    lang,
    title: source.title.trim() || text.split('\n')[0]?.slice(0, 60) || 'Untitled',
    text,
    course: '',
    order: 0,
    createdAt: now,
    updatedAt: now,
    openedAt: 0,
    position: 0,
    furthest: 0,
    finishedAt: 0,
    vocab: [...vocab],
    words,
    sentences,
    // Timing is only right while every caption still has its own line.
    ...(source.cues?.length === paragraphs.length && { cues: source.cues }),
    ...(source.translations && { translations: source.translations }),
    ...extra,
  }
}

export interface WordCounts {
  known: number
  /** Saved, but not known yet. */
  seen: number
  /** Never saved. */
  unknown: number
}

/** How well someone knows the different words of a text. Ignored words are left out. */
export function countWords(norms: Iterable<string>, saved: Map<string, Term>): WordCounts {
  const counts = { known: 0, seen: 0, unknown: 0 }
  for (const norm of norms) {
    const status = saved.get(norm)?.status
    if (status === undefined) counts.unknown++
    else if (status === KNOWN) counts.known++
    else if (status !== IGNORED) counts.seen++
  }
  return counts
}
