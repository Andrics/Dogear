import type { Lesson } from '../db'
import { findPlaces } from './edition'
import { parseText } from './text'

export interface Bookmark {
  /** Position in the whole lesson. */
  sentence: number
  /** When it was added or removed. */
  at: number
  /** Kept after removing one, so that another device doesn't bring it back. */
  removed?: true
}

/** Both devices' bookmarks. For each place the latest change wins. */
export function mergeBookmarks(a: Bookmark[] = [], b: Bookmark[] = []): Bookmark[] {
  const latest = new Map<number, Bookmark>()
  for (const mark of [...a, ...b]) {
    const other = latest.get(mark.sentence)
    if (!other || mark.at > other.at || (mark.at === other.at && mark.removed)) {
      latest.set(mark.sentence, mark)
    }
  }
  return [...latest.values()].sort((x, y) => x.sentence - y.sentence)
}

/** The ones to show, in the order of the text. */
export const bookmarksOf = (lesson: Pick<Lesson, 'bookmarks'>) =>
  (lesson.bookmarks ?? []).filter((mark) => !mark.removed)

/** Finds the same sentences again after the text was edited. The others are dropped. */
export function moveBookmarks(from: Lesson, to: Lesson): Bookmark[] {
  if (from.text === to.text) return from.bookmarks ?? []
  const sentences = (lesson: Lesson) =>
    parseText(lesson.text, lesson.lang).flatMap((p) => p.sentences.map((s) => s.text))
  const [before, after] = [sentences(from), sentences(to)]
  if (before.join('').replace(/\s+/g, '') === after.join('').replace(/\s+/g, '')) {
    // Only the lines were divided differently.
    const { at } = findPlaces(from, to)
    return mergeBookmarks(bookmarksOf(from).map((b) => ({ ...b, sentence: at(b.sentence) ?? 0 })))
  }
  return mergeBookmarks(
    bookmarksOf(from).flatMap((mark) => {
      const text = before[mark.sentence]
      const places = after.flatMap((other, i) => (other === text ? [i] : []))
      // A sentence that comes back several times keeps its turn.
      const turn = before.slice(0, mark.sentence).filter((other) => other === text).length
      const sentence = places[turn] ?? places.at(-1)
      return sentence === undefined ? [] : [{ ...mark, sentence }]
    }),
  )
}
