import type { Lesson } from '../db'
import { moveBookmarks } from './bookmarks'
import {
  type Content,
  findPlaces,
  isEdited,
  markOf,
  moveTranslations,
  nextEdition,
} from './edition'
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

/**
 * The lesson with other content. What is tied to the old text moves along where the same
 * sentences are still there, and starts over where they aren't.
 */
export function replaceContent(
  old: Lesson,
  source: Content & { title?: string },
  device: string,
  time = Date.now(),
): Lesson {
  // Never earlier than what it replaces, even when the clock was set back.
  const now = Math.max(time, old.updatedAt + 1)
  const built = buildLesson({ ...source, title: source.title ?? old.title }, old.lang, {}, now)
  const { title, text, vocab, words, sentences } = built
  // Without `split`, Japanese is counted again with the words of the new text.
  const { cues: _c, translations: _t, split: _s, bookmarks, credit, ...kept } = old
  const translations = source.translations ?? moveTranslations(old, built)
  const content: Content = {
    text,
    ...(built.cues && { cues: built.cues }),
    ...(translations && { translations }),
  }
  if (markOf(content) === markOf(old)) return { ...old, title, updatedAt: now }

  const places = findPlaces(old, built)
  const furthest = places.until(old.furthest)
  return {
    ...kept,
    ...content,
    title,
    vocab,
    words,
    sentences,
    position: places.at(old.position) ?? 0,
    furthest,
    finishedAt: old.text === text || (furthest > 0 && furthest >= sentences) ? old.finishedAt : 0,
    // Another text altogether isn't by the same people.
    ...(credit && isEdited(old, built) && { credit }),
    ...(bookmarks && { bookmarks: moveBookmarks(old, built) }),
    updatedAt: now,
    edition: nextEdition(old, content, device, now),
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
