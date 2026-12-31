import { DAY, fromWait, type Grade, type Memory, remember, waitDays } from './memory'

export { DAY, type Grade }

/** 1 to 4 are stages of learning. */
export const IGNORED = 0
export const KNOWN = 5
export type Status = 0 | 1 | 2 | 3 | 4 | 5

export const STATUS_NAMES: Record<Status, string> = {
  0: 'Ignored',
  1: 'Just met',
  2: 'Rings a bell',
  3: 'Getting there',
  4: 'Almost known',
  5: 'Known',
}

/** Anything that can be reviewed. */
export interface Card {
  status: Status
  meaning: string
  createdAt: number
  updatedAt: number
  /** When it should next be reviewed. 0 for ignored words, and for ones known since before known words came back. */
  due: number
  /** Missing until its first review. */
  memory?: Memory
}

export interface Term extends Card {
  /** `${lang}|${parts joined by a space}` */
  id: string
  lang: string
  /** As it should be shown. */
  text: string
  /** Stored form of each word. A single word has one part. */
  parts: string[]
  note: string
  /** A sentence the word was met in. */
  context: string
}

export const MINUTE = 60_000

/**
 * How many days a card is expected to last in each stage. Reviews put a card in the last
 * stage it lasts long enough for, and picking a stage by hand sets the wait to its days.
 */
const STAGE_DAYS: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 1, 2: 2, 3: 7, 4: 21, 5: 60 }

/** Known words only come back a few at a time, so they never bury the ones being learned. */
export const CHECKS_A_DAY = 10

export function termId(lang: string, parts: string[]): string {
  return `${lang}|${parts.join(' ')}`
}

export function isLearning(status: Status): status is 1 | 2 | 3 | 4 {
  return status >= 1 && status <= 4
}

/** The stored forms of the single words that are known. */
export function knownWords(terms: Iterable<Term>): string[] {
  const known: string[] = []
  for (const { status, parts } of terms) {
    if (status === KNOWN && parts.length === 1) known.push(parts[0] as string)
  }
  return known
}

/**
 * How many words are known. Each written form counts, so "go" and "went" are two, and this
 * is not the size of someone's vocabulary. `src/forms.ts` counts them as one.
 */
export const countKnown = (terms: Iterable<Term>): number => knownWords(terms).length

export function isStatus(value: unknown): value is Status {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 5
}

export function dueAfter(status: Status, now: number): number {
  return status === IGNORED ? 0 : now + STAGE_DAYS[status] * DAY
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

/** Ways to put saved cards in order. Newer cards come first where the rest is equal. */
export const ORDERS = {
  newest: 'Newest first',
  level: 'New to known',
  az: 'A to Z',
}
export type Order = keyof typeof ORDERS

export function inOrder<T extends Card & { text: string }>(
  cards: T[],
  order: Order,
  lang: string,
): T[] {
  const { compare } = new Intl.Collator(lang)
  const newest = (a: T, b: T) => b.createdAt - a.createdAt || compare(a.text, b.text)
  // Ignored cards aren't on the way to being known, so they go last.
  const stage = ({ status }: T) => (status === IGNORED ? KNOWN + 1 : status)
  return [...cards].sort(
    order === 'az'
      ? (a, b) => compare(a.text, b.text)
      : order === 'level'
        ? (a, b) => stage(a) - stage(b) || newest(a, b)
        : newest,
  )
}

/** Sets a stage by hand, which also restarts the wait for the next review. */
export function withStatus<T extends Card>(card: T, status: Status, now = Date.now()): T {
  if (card.status === status) return card
  const { memory: _, ...rest } = card
  return { ...rest, status, due: dueAfter(status, now), updatedAt: now } as T
}

/** When a card comes back. */
function dueAt(card: Card): number {
  return card.status === KNOWN && card.due === 0 ? dueAfter(KNOWN, card.updatedAt) : card.due
}

/** What is known about a card before a review. Null when it was never reviewed. */
function memoryOf(card: Card): Pick<Memory, 'stability' | 'difficulty' | 'at'> | null {
  if (card.memory?.due === card.due) return card.memory
  if (card.status === IGNORED || card.status === 1) return null
  // It got here without FSRS, so its stage says how long it was expected to last.
  const days = STAGE_DAYS[card.status]
  return { ...fromWait(days), at: dueAt(card) - days * DAY }
}

function stageFor(stability: number): Status {
  return ([5, 4, 3, 2] as const).find((stage) => stability >= STAGE_DAYS[stage]) ?? 1
}

/**
 * Applies a review answer. The stage follows from how long the card is now expected to last,
 * so the colours in the reader always show the same thing the reviews do.
 */
export function review<T extends Card>(card: T, grade: Grade, now = Date.now()): T {
  if (card.status === IGNORED) return card
  const before = memoryOf(card)
  const { stability, difficulty } = remember(before, before ? now - before.at : 0, grade)
  const missed = grade === 'again'
  const stage = stageFor(stability)
  const due = now + (missed ? 10 * MINUTE : waitDays({ stability, difficulty }) * DAY)
  const checked = card.status === KNOWN ? now : card.memory?.checked
  const again = !!before && now - before.at < DAY / 2
  const misses = (card.memory?.misses ?? 0) + (missed && !again ? 1 : 0)
  return {
    ...card,
    // A missed card always goes back to being learned.
    status: missed && stage === KNOWN ? 4 : stage,
    due,
    memory: {
      stability,
      difficulty,
      at: now,
      due,
      ...(checked && { checked }),
      ...(misses > 0 && { misses }),
    },
    updatedAt: now,
  }
}

/**
 * The cards to review now: first the ones being learned, longest waiting first, then a few
 * known ones to check. A known card without a meaning has nothing to check an answer against.
 */
export function dueCards<T extends Card>(cards: Iterable<T>, now = Date.now()): T[] {
  const learning: T[] = []
  const known: T[] = []
  const today = new Date(now).setHours(0, 0, 0, 0)
  let checks = CHECKS_A_DAY
  for (const card of cards) {
    if ((card.memory?.checked ?? 0) >= today) checks--
    if (dueAt(card) > now) continue
    if (isLearning(card.status)) learning.push(card)
    else if (card.status === KNOWN && card.meaning) known.push(card)
  }
  const waiting = (a: T, b: T) => dueAt(a) - dueAt(b) || a.createdAt - b.createdAt
  return [...learning.sort(waiting), ...known.sort(waiting).slice(0, Math.max(0, checks))]
}

/** Short wording for how long until the next review, such as "3 days". */
export function waitLabel(card: Card, grade: Grade, now = Date.now()): string {
  const wait = review(card, grade, now).due - now
  if (wait < DAY) return `${Math.round(wait / MINUTE)} min`
  const days = Math.round(wait / DAY)
  if (days >= 365) return '1 year'
  if (days >= 60) return `${Math.round(days / 30.4)} months`
  return days === 1 ? '1 day' : `${days} days`
}
