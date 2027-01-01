// Classic audiobooks people can download inside the app. `stories/buildbooks.ts` publishes a list
// for each language and a small file for each chapter, with its text and when each line is read.
// The sound stays where LibriVox keeps it, at the Internet Archive, and comes straight from there.
import type { PublishedFile } from './stories'

export const BOOKS_FORMAT = 1

/** What the credits of a book say instead of a license. */
export const PUBLIC_DOMAIN = 'Public domain'
export const LIBRIVOX = 'LibriVox'

/** Languages that have books. Only these show the way to them. */
export const BOOK_LANGUAGES = new Set('de el es fi fr it ja ko nl pl pt ru sv zh'.split(' '))

/** A chapter, which becomes a lesson. */
export interface ChapterOffer extends PublishedFile {
  /** The book and the place in it, such as "candide-003". The same in every version. */
  id: string
  title: string
  /** The book, which the library shows its chapters under. */
  book: string
  /** From 1. */
  place: number
  seconds: number
  sound: {
    url: string
    /** About how many bytes. The Internet Archive sometimes makes its files again. */
    size: number
  }
}

export interface BookOffer {
  id: string
  title: string
  /** The title in English, when that isn't the language of the book. */
  english?: string
  author: string
  reader: string
  /** When it first came out. */
  year: number
  chapters: ChapterOffer[]
}

export interface BookList {
  format: number
  books: BookOffer[]
}

export const chapterLessonId = (lang: string, id: string) => `book-${lang}-${id}`

export const secondsOf = (chapters: ChapterOffer[]) => chapters.reduce((n, c) => n + c.seconds, 0)

export const bytesOf = (chapters: ChapterOffer[]) =>
  chapters.reduce((n, { size, sound }) => n + size + sound.size, 0)

/** Such as "4 h 5 min". */
export function duration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60))
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
  return [hours && `${hours} h`, (rest || !hours) && `${rest} min`].filter(Boolean).join(' ')
}

/**
 * Lines that belong to the same paragraph. In a book every sentence has its own line, so that
 * it lights up when it is read, but on a page they should run on. `starts` are the lines that
 * a paragraph starts with, and without them every line is one.
 */
export function runOn<T extends { index: number }>(lines: T[], starts?: number[]): T[][] {
  if (!starts) return lines.map((line) => [line])
  const first = new Set(starts)
  const groups: T[][] = []
  for (const line of lines) {
    const open = groups.at(-1)
    if (open && !first.has(line.index)) open.push(line)
    else groups.push([line])
  }
  return groups
}
