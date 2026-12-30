import { describe, expect, it } from 'vitest'
import {
  CHECKS_A_DAY,
  DAY,
  dueCards,
  type Grade,
  inOrder,
  KNOWN,
  MINUTE,
  newTerm,
  review,
  type Status,
  type Term,
  waitLabel,
  withStatus,
} from '../../src/lib/terms'

const NOW = new Date(2027, 0, 15, 12).getTime()
const term = (status: Status, change: Partial<Term> = {}) =>
  newTerm(
    { lang: 'es', text: 'casa', parts: ['casa'], meaning: 'house', status, due: NOW, ...change },
    NOW - 30 * DAY,
  )
/** Answers on the day the word comes back, every time. */
const answer = (word: Term, ...grades: Grade[]) =>
  grades.reduce((t, grade) => review(t, grade, t.due), word)

describe('review', () => {
  it('waits longer after each right answer, until the word is known', () => {
    let word = term(1)
    const waits: number[] = []
    const stages: Status[] = []
    while (word.status !== KNOWN) {
      const now = word.due
      word = review(word, 'good', now)
      waits.push((word.due - now) / DAY)
      stages.push(word.status)
    }
    expect(waits).toEqual(waits.toSorted((a, b) => a - b))
    expect(waits[0]).toBe(2)
    expect(stages).toEqual([2, 3, 4, 5])
  })

  it('fits the wait to how well this word goes', () => {
    const easy = answer(term(1), 'easy', 'good')
    const hard = answer(term(1), 'hard', 'good')
    const waitOf = (t: Term) => t.due - t.updatedAt
    expect(waitOf(easy)).toBeGreaterThan(waitOf(hard) * 2)
    // Two words in the same place, one of which was missed on the way there.
    const missed = answer(term(1), 'good', 'good', 'again', 'good')
    const smooth = answer(term(1), 'good', 'good', 'good')
    expect(waitOf(missed)).toBeLessThan(waitOf(smooth) / 2)
  })

  it('gives credit for remembering a word long after it was due', () => {
    const word = answer(term(1), 'good', 'good')
    const late = review(word, 'good', word.due + 60 * DAY)
    expect(late.due - late.updatedAt).toBeGreaterThan(
      review(word, 'good', word.due).due - word.due + 10 * DAY,
    )
  })

  it('moves a forgotten word down and shows it again soon', () => {
    const next = review(term(4), 'again', NOW)
    expect(next.status).toBeLessThan(4)
    expect(next.status).toBeGreaterThanOrEqual(1)
    expect(next.due).toBe(NOW + 10 * MINUTE)
    expect(review(term(1), 'again', NOW).status).toBe(1)
  })

  it('does not count a second look on the same day as remembering for days', () => {
    const missed = review(term(4), 'again', NOW)
    const again = review(missed, 'good', NOW + MINUTE)
    expect(again.due - NOW).toBeLessThan(7 * DAY)
  })

  it('leaves ignored words alone', () => {
    const ignored = term(0)
    expect(review(ignored, 'good', NOW)).toBe(ignored)
  })

  it('never lowers a stage after a right answer, whichever stage it started from', () => {
    for (const status of [1, 2, 3, 4, 5] as const) {
      for (const grade of ['hard', 'good', 'easy'] as const) {
        expect(review(term(status), grade, NOW).status).toBeGreaterThanOrEqual(status)
      }
    }
  })

  it('promises the same wait that it then uses', () => {
    expect(waitLabel(term(1), 'again', NOW)).toBe('10 min')
    expect(waitLabel(term(1), 'hard', NOW)).toBe('1 day')
    expect(waitLabel(term(1), 'good', NOW)).toBe('2 days')
    expect(waitLabel(term(4), 'good', NOW)).toMatch(/^\d months$/)
    expect(waitLabel(answer(term(5), 'easy', 'easy'), 'easy', NOW + 900 * DAY)).toBe('1 year')
  })
})

describe('a word an older version of the app has changed', () => {
  /** What reviewing did before FSRS. It kept fields it didn't know about. */
  const oldGood = (t: Term, now: number): Term => {
    const status = (t.status + 1) as 2 | 3 | 4 | 5
    const days = { 2: 3, 3: 7, 4: 21, 5: 0 }[status]
    return { ...t, status, due: days ? now + days * DAY : 0, updatedAt: now }
  }

  it('goes on from the stage it has now, not from what FSRS last knew', () => {
    const before = answer(term(1), 'good')
    const old = oldGood(oldGood(before, before.due), before.due + 7 * DAY)
    expect(old).toMatchObject({ status: 4, memory: before.memory })
    const { memory: _, ...bare } = old
    const next = review(old, 'good', old.due)
    expect(next).toEqual(review(bare as Term, 'good', old.due))
    expect(next.status).toBe(KNOWN)
  })

  it('starts from the stage of a word that was never reviewed with FSRS', () => {
    const waits = ([1, 2, 3, 4, 5] as const).map((s) => review(term(s), 'good', NOW).due - NOW)
    expect(waits).toEqual(waits.toSorted((a, b) => a - b))
    expect(new Set(waits).size).toBe(5)
  })
})

describe('dueCards', () => {
  it('lists learning words that are due, longest waiting first', () => {
    const late = term(1, { due: NOW - 2 })
    const later = term(2, { due: NOW - 5 })
    const notYet = term(2, { due: NOW + 1 })
    expect(dueCards([late, notYet, later, term(0, { due: 0 })], NOW)).toEqual([later, late])
  })

  it('brings known words back after two months, behind the ones being learned', () => {
    const learning = term(1)
    // Words known since before known words came back have no due date.
    const old = term(5, { due: 0, updatedAt: NOW - 61 * DAY })
    const recent = term(5, { due: 0, updatedAt: NOW - 59 * DAY })
    expect(dueCards([old, recent, learning], NOW)).toEqual([learning, old])
    expect(dueCards([withStatus(learning, KNOWN, NOW)], NOW + 59 * DAY)).toHaveLength(0)
    expect(dueCards([withStatus(learning, KNOWN, NOW)], NOW + 61 * DAY)).toHaveLength(1)
  })

  it('leaves out known words with no meaning to check against', () => {
    expect(dueCards([term(5, { due: 0, updatedAt: 0, meaning: '' })], NOW)).toEqual([])
  })

  it('checks only a few known words a day', () => {
    const known = Array.from({ length: 30 }, (_, i) => term(5, { id: `es|${i}`, due: NOW - i }))
    const first = dueCards(known, NOW)
    expect(first).toHaveLength(CHECKS_A_DAY)
    const after = known.map((t) => {
      const at = first.indexOf(t)
      return at === -1 ? t : review(t, at % 2 ? 'good' : 'again', NOW)
    })
    const left = dueCards(after, NOW + MINUTE)
    expect(left).toHaveLength(0)
    const tomorrow = dueCards(after, NOW + DAY)
    expect(tomorrow.filter((t) => t.status === KNOWN)).toHaveLength(CHECKS_A_DAY)
    // The ones that were missed are being learned again.
    expect(tomorrow.filter((t) => t.status !== KNOWN)).toHaveLength(CHECKS_A_DAY / 2)
  })
})

describe('withStatus', () => {
  it('restarts the wait when the stage changes, and forgets earlier reviews', () => {
    const reviewed = answer(term(1), 'good')
    const picked = withStatus(reviewed, 4, NOW)
    expect(picked.due).toBe(NOW + 21 * DAY)
    expect(picked).not.toHaveProperty('memory')
    expect(withStatus(reviewed, 0, NOW).due).toBe(0)
  })

  it('changes nothing when the stage is the same', () => {
    const same = term(2)
    expect(withStatus(same, 2, NOW + 1)).toBe(same)
  })
})

describe('inOrder', () => {
  const card = (text: string, status: Status, createdAt: number) =>
    newTerm({ lang: 'es', text, parts: [text], status, createdAt }, NOW)
  const cards = [card('zorro', 1, 1), card('árbol', 5, 2), card('nube', 0, 3), card('barco', 1, 4)]
  const texts = (order: Parameters<typeof inOrder>[1]) =>
    inOrder(cards, order, 'es').map((c) => c.text)

  it('puts the newest first', () => {
    expect(texts('newest')).toEqual(['barco', 'nube', 'árbol', 'zorro'])
  })
  it('goes from new to known, with ignored ones last', () => {
    expect(texts('level')).toEqual(['barco', 'zorro', 'árbol', 'nube'])
  })
  it('sorts by the alphabet of the language, accents included', () => {
    expect(texts('az')).toEqual(['árbol', 'barco', 'nube', 'zorro'])
  })
})
