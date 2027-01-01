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
  const { cues: _c, translations: _t, split: _s, bookmarks, credit, starts, ...kept } = old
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
    // The lines are no longer the same ones.
    ...(starts && old.text === text && { starts }),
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

/** How far someone got, or null when they haven't started. */
export function progressOf(lesson: Lesson): string | null {
  if (lesson.finishedAt) return 'Finished'
  if (lesson.furthest === 0) return null
  return `${Math.round((lesson.furthest / Math.max(1, lesson.sentences)) * 100)}% read`
}

/**
 * Where a lesson opens. Without text there is nothing to read: a recording can get some, and
 * otherwise its video may still have to come from elsewhere.
 */
export function lessonPath(lesson: Lesson, has: { filmed: boolean; recorded: boolean }) {
  const view = has.filmed ? 'watch' : lesson.text ? 'read' : has.recorded ? 'subtitles' : 'watch'
  return `${view}/${lesson.id}`
}

/** The start of a text, cut between words where the language has spaces. */
export function previewOf(text: string, most = 400): string {
  // Only the start is looked at, since a text can be a whole book.
  const start = cleanText(text.slice(0, most * 4))
  if (start.length <= most) return start
  // Whole characters, so that none is cut in half.
  let cut = ''
  for (const character of start) {
    if (cut.length + character.length > most) break
    cut += character
  }
  const space = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'))
  return `${(space > most / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** A title without what Windows and Android refuse in the name of a file. */
export const fileName = (title: string) =>
  title
    // biome-ignore lint/suspicious/noControlCharactersInRegex: these are what it takes out
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[\s.]+$/, '')

const ENDINGS: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac',
}

/** The type that a recording's name tells. Empty when it doesn't, and then players find out. */
export function typeOfAudio(name: string): string {
  const ending = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return Object.entries(ENDINGS).find(([, known]) => known === ending)?.[0] ?? ''
}

/** What a lesson's recording is called when it's saved as a file: its title, and its own ending. */
export function audioFileName(title: string, recording: { name: string; blob: Blob }): string {
  const own = /\.([a-z0-9]{2,5})$/i.exec(recording.name)?.[1]
  const ending = own ?? ENDINGS[recording.blob.type.split(';')[0] ?? '']
  return `${fileName(title) || 'audio'}${ending ? `.${ending.toLowerCase()}` : ''}`
}
