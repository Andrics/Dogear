import { describe, expect, it } from 'vitest'
import { bookmarksOf, mergeBookmarks, moveBookmarks } from '../../src/lib/bookmarks'
import { buildLesson } from '../../src/lib/lesson'

const lesson = (text: string, places: number[] = []) =>
  buildLesson({ title: 'a', text }, 'es', {
    bookmarks: places.map((sentence) => ({ sentence, at: 1 })),
  })

describe('bookmarks', () => {
  it('keeps the latest change to each place, in any order', () => {
    const a = [
      { sentence: 4, at: 1 },
      { sentence: 9, at: 1 },
    ]
    const b = [
      { sentence: 2, at: 5 },
      { sentence: 4, at: 3, removed: true as const },
    ]
    const merged = mergeBookmarks(a, b)
    expect(mergeBookmarks(b, a)).toEqual(merged)
    expect(bookmarksOf({ bookmarks: merged }).map((m) => m.sentence)).toEqual([2, 9])
  })

  it('stay at their sentence when the text is edited', () => {
    const before = lesson('Uno. Dos. Uno. Tres.', [1, 2, 3])
    const after = lesson('Cero. Uno. Dos. Uno. Cuatro.')
    expect(moveBookmarks(before, after).map((m) => m.sentence)).toEqual([2, 3])
  })
})
