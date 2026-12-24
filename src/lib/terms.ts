/** 1 to 4 are stages of learning. */
export const IGNORED = 0
export const KNOWN = 5
export type Status = 0 | 1 | 2 | 3 | 4 | 5
export type Grade = 'again' | 'hard' | 'good' | 'easy'

export const STATUS_NAMES: Record<Status, string> = {
  0: 'Ignored',
  1: 'Just met',
  2: 'Rings a bell',
  3: 'Getting there',
  4: 'Almost known',
  5: 'Known',
}

export interface Term {
  /** `${lang}|${parts joined by a space}` */
  id: string
  lang: string
  /** As it should be shown. */
  text: string
  /** Stored form of each word. A single word has one part. */
  parts: string[]
  status: Status
  meaning: string
  note: string
  /** A sentence the word was met in. */
  context: string
  createdAt: number
  updatedAt: number
  /** When it should next be reviewed. Only meaningful while learning. */
  due: number
}

export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

/** Days until the next review once a word has reached a stage. */
const INTERVAL_DAYS: Record<1 | 2 | 3 | 4, number> = { 1: 1, 2: 3, 3: 7, 4: 21 }

export function termId(lang: string, parts: string[]): string {
  return `${lang}|${parts.join(' ')}`
}

export function isLearning(status: Status): status is 1 | 2 | 3 | 4 {
  return status >= 1 && status <= 4
}

/**
 * How many words are known. Each written form counts, so "go" and "went" are two, and this
 * is not the size of someone's vocabulary.
 */
export function countKnown(terms: Iterable<Term>): number {
  let known = 0
  for (const t of terms) if (t.status === KNOWN && t.parts.length === 1) known++
  return known
}

export function isStatus(value: unknown): value is Status {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 5
}

export function dueAfter(status: Status, now: number): number {
  return isLearning(status) ? now + INTERVAL_DAYS[status] * DAY : 0
}

export function newTerm(
  init: Pick<Term, 'lang' | 'text' | 'parts'> & Partial<Term>,
  now = Date.now(),
): Term {
  const status = init.status ?? 1
  return {
    meaning: '',
    note: '',
    context: '',
    createdAt: now,
    updatedAt: now,
    due: dueAfter(status, now),
    ...init,
    status,
    id: termId(init.lang, init.parts),
  }
}

/** Sets a stage by hand, which also restarts the wait for the next review. */
export function withStatus(term: Term, status: Status, now = Date.now()): Term {
  if (term.status === status) return term
  return { ...term, status, due: dueAfter(status, now), updatedAt: now }
}

/**
 * Applies a review answer. A right answer moves the word up a stage and a wrong one
 * moves it down, so the colours in the reader always show the same thing the reviews do.
 */
export function review(term: Term, grade: Grade, now = Date.now()): Term {
  if (!isLearning(term.status)) return term
  const step = { again: -1, hard: 0, good: 1, easy: 2 }[grade]
  const status = Math.min(KNOWN, Math.max(1, term.status + step)) as Status
  const due =
    grade === 'again' ? now + 10 * MINUTE : grade === 'hard' ? now + DAY : dueAfter(status, now)
  return { ...term, status, due, updatedAt: now }
}

export function dueTerms(terms: Iterable<Term>, now = Date.now()): Term[] {
  return [...terms]
    .filter((t) => isLearning(t.status) && t.due <= now)
    .sort((a, b) => a.due - b.due || a.createdAt - b.createdAt)
}

/** Short wording for how long until the next review, such as "3 days". */
export function waitLabel(term: Term, grade: Grade, now = Date.now()): string {
  const next = review(term, grade, now)
  if (next.status === KNOWN) return 'known'
  const wait = next.due - now
  if (wait < DAY) return `${Math.round(wait / MINUTE)} min`
  const days = Math.round(wait / DAY)
  return days === 1 ? '1 day' : `${days} days`
}
