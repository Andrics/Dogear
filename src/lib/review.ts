import { foldHanzi } from './hanzi'
import { language } from './languages'
import { isSentence, type SentenceCard } from './sentences'
import { dueCards, type Grade, isLearning, KNOWN, type Term } from './terms'
import { joinWords, wordsOf } from './text'

type Saved = Term | SentenceCard

export const MODES = {
  flip: 'Recall the meaning',
  listen: 'Listen and recall',
  type: 'Type the word',
  mixed: 'A mix that gets harder',
}
export type Mode = keyof typeof MODES
/** What the front of a card asks. */
export type Face = Exclude<Mode, 'mixed'>

export const KINDS = {
  all: 'Words and sentences',
  words: 'Only words',
  sentences: 'Only sentences',
}
export type Kind = keyof typeof KINDS

/** Cards in one go. 0 is all of them. */
export const SIZES = [10, 20, 50, 100, 0]

/** A missed card comes back after this many others, so it isn't just repeated from memory. */
const GAP = 8
/** Missed on this many different occasions, a card needs something other than more reviews. */
export const HARD_AFTER = 4

export const ofKind = <T extends Saved>(cards: T[], kind: Kind): T[] =>
  kind === 'all' ? cards : cards.filter((c) => isSentence(c) === (kind === 'sentences'))

/**
 * How to ask for a card. Whole sentences are never typed, since that tests spelling more than
 * memory, and neither is a word without a meaning to go by.
 */
export function faceOf(card: Saved, mode: Mode): Face {
  const typed = !isSentence(card) && !!card.meaning
  if (mode !== 'mixed') return mode === 'type' && !typed ? 'flip' : mode
  if (card.status === 2) return 'listen'
  if (card.status === 3 || card.status === 4) return typed ? 'type' : 'listen'
  return 'flip'
}

/** What is waiting: cards never reviewed, ones being learned, and known ones to check. */
export function countDue(due: Saved[]) {
  const checks = due.filter((c) => c.status === KNOWN).length
  const fresh = due.filter((c) => c.status === 1 && !c.memory).length
  return { fresh, learning: due.length - fresh - checks, checks }
}

/** The cards being learned that aren't due yet, soonest first. */
export const aheadCards = <T extends Saved>(cards: Iterable<T>, now = Date.now()): T[] =>
  [...cards].filter((c) => isLearning(c.status) && c.due > now).sort((a, b) => a.due - b.due)

/** How many of the cards being learned come back by the end of tomorrow, and within a week. */
export function upcoming(cards: Iterable<Saved>, now = Date.now()) {
  const midnight = (days: number) => {
    const day = new Date(now)
    return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days).getTime()
  }
  const ahead = aheadCards(cards, now)
  const before = (time: number) => ahead.filter((c) => c.due < time).length
  return { tomorrow: before(midnight(2)), week: before(midnight(8)) }
}

export const pick = (cards: Saved[], kind: Kind, size: number, now = Date.now()): string[] =>
  ofKind(dueCards(cards, now), kind)
    .slice(0, size || undefined)
    .map((c) => c.id)

/** One sitting. The first card in the queue is the one being asked. */
export interface Session {
  queue: string[]
  done: string[]
  /** Cards that were missed at least once. */
  missed: string[]
}

export const newSession = (queue: string[]): Session => ({ queue, done: [], missed: [] })

const without = (ids: string[], id: string) => ids.filter((other) => other !== id)

/** Takes a card out without an answer. */
export const drop = (session: Session, id: string): Session => ({
  ...session,
  queue: without(session.queue, id),
})

export function answered(session: Session, id: string, grade: Grade): Session {
  const rest = without(session.queue, id)
  if (grade !== 'again') return { ...session, queue: rest, done: [...session.done, id] }
  return {
    ...session,
    queue: [...rest.slice(0, GAP), id, ...rest.slice(GAP)],
    missed: [...without(session.missed, id), id],
  }
}

export type Verdict = 'right' | 'close' | 'wrong'

/** Without accents and other marks. */
const bare = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '')

/** Whether one letter added, left out, changed or swapped with its neighbour is all that differs. */
function oneSlip(a: string, b: string): boolean {
  const [x, y] = [[...a], [...b]]
  let start = 0
  while (start < x.length && x[start] === y[start]) start++
  let end = 0
  while (end < Math.min(x.length, y.length) - start && x.at(-1 - end) === y.at(-1 - end)) end++
  const [p, q] = [x.slice(start, x.length - end), y.slice(start, y.length - end)]
  return (
    Math.max(p.length, q.length) <= 1 ||
    (p.length === 2 && q.length === 2 && p[0] === q[1] && p[1] === q[0])
  )
}

/** Compares a typed answer with the word. Missing accents and a typing slip count as close. */
export function check(answer: string, { parts, lang }: Pick<Term, 'parts' | 'lang'>): Verdict {
  const given = joinWords(wordsOf(answer, lang), lang)
  const wanted = joinWords(parts, lang)
  if (given === wanted || (lang === 'zh' && foldHanzi(given) === foldHanzi(wanted))) return 'right'
  if (!given) return 'wrong'
  if (bare(given) === bare(wanted)) return 'close'
  // In a short word, or one written with characters, another letter is another word.
  const long = [...wanted].length >= 5 && !language(lang).unspaced
  return long && oneSlip(bare(given), bare(wanted)) ? 'close' : 'wrong'
}

/** The answers to choose from. Two are quicker, and FSRS does just as well with them. */
export const gradesFor = (four: boolean): Grade[] =>
  four ? ['again', 'hard', 'good', 'easy'] : ['again', 'good']

/** The answer that fits what was typed. A slip isn't forgetting, so without Hard it's known. */
export function suggest(verdict: Verdict | null, four: boolean): Grade {
  if (verdict === 'wrong') return 'again'
  return verdict === 'close' && four ? 'hard' : 'good'
}
