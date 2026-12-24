import { describe, expect, it } from 'vitest'
import {
  DAY,
  dueTerms,
  KNOWN,
  MINUTE,
  newTerm,
  review,
  type Status,
  waitLabel,
  withStatus,
} from '../../src/lib/terms'

const NOW = 1_800_000_000_000
const term = (status: Status, due = NOW) =>
  newTerm({ lang: 'es', text: 'casa', parts: ['casa'], status, due }, NOW)

describe('review', () => {
  it('moves a word up a stage when it was known', () => {
    const next = review(term(1), 'good', NOW)
    expect(next.status).toBe(2)
    expect(next.due).toBe(NOW + 3 * DAY)
  })

  it('makes a word known after the last stage', () => {
    expect(review(term(4), 'good', NOW).status).toBe(KNOWN)
    expect(review(term(3), 'easy', NOW).status).toBe(KNOWN)
  })

  it('moves a forgotten word down and shows it again soon', () => {
    const next = review(term(3), 'again', NOW)
    expect(next.status).toBe(2)
    expect(next.due).toBe(NOW + 10 * MINUTE)
    expect(review(term(1), 'again', NOW).status).toBe(1)
  })

  it('keeps the stage of a hard word', () => {
    expect(review(term(3), 'hard', NOW)).toMatchObject({ status: 3, due: NOW + DAY })
  })

  it('leaves known and ignored words alone', () => {
    expect(review(term(5), 'again', NOW).status).toBe(5)
    expect(review(term(0), 'good', NOW).status).toBe(0)
  })

  it('promises the same wait that it then uses', () => {
    expect(waitLabel(term(1), 'again', NOW)).toBe('10 min')
    expect(waitLabel(term(1), 'hard', NOW)).toBe('1 day')
    expect(waitLabel(term(1), 'good', NOW)).toBe('3 days')
    expect(waitLabel(term(4), 'good', NOW)).toBe('known')
  })
})

describe('dueTerms', () => {
  it('lists learning words that are due, longest waiting first', () => {
    const late = term(1, NOW - 2)
    const later = term(2, NOW - 5)
    const notYet = term(2, NOW + 1)
    expect(dueTerms([late, notYet, later, term(5, 0), term(0, 0)], NOW)).toEqual([later, late])
  })
})

describe('withStatus', () => {
  it('restarts the wait when the stage changes', () => {
    expect(withStatus(term(1), 4, NOW).due).toBe(NOW + 21 * DAY)
    expect(withStatus(term(1), 5, NOW).due).toBe(0)
  })

  it('changes nothing when the stage is the same', () => {
    const same = term(2)
    expect(withStatus(same, 2, NOW + 1)).toBe(same)
  })
})
