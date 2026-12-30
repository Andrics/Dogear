import { Rating } from 'ts-fsrs'
import { FSRS6_DEFAULT_WEIGHTS, FSRS6Model } from 'ts-fsrs/models/fsrs-6'

export type Grade = 'again' | 'hard' | 'good' | 'easy'

/** What FSRS keeps about a card. https://github.com/open-spaced-repetition/awesome-fsrs/wiki */
export interface Memory {
  /** Days until the chance of remembering it drops to 90%. */
  stability: number
  /** From 1 to 10. */
  difficulty: number
  /** When it was last reviewed. */
  at: number
  /**
   * The due date this led to. When the card has another one, its stage was changed by hand or
   * by an older version of the app since, and this no longer describes it.
   */
  due: number
  /** When it last came up as a known card. */
  checked?: number
  /** On how many occasions it was missed. Missing it again soon after doesn't add to this. */
  misses?: number
}

export const DAY = 24 * 60 * 60_000

/** The chance of still remembering a card on the day it comes back. */
const RETENTION = 0.9
/** So that nothing disappears for good. */
const LONGEST_WAIT = 365

const model = FSRS6Model.create({
  config: { weights: [...FSRS6_DEFAULT_WEIGHTS], enableShortTerm: true, numRelearningSteps: 1 },
})
const RATINGS = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
} as const

type Strength = Pick<Memory, 'stability' | 'difficulty'>

/** A card with nothing but a wait in days, seen as one of average difficulty. */
export function fromWait(days: number): Strength {
  const { difficulty } = model.step({ memoryState: null, rating: Rating.Good, elapsedDays: 0 })
  return { stability: days, difficulty }
}

/** The strength after an answer. Without one before, this is the first review. */
export function remember(before: Strength | null, elapsed: number, grade: Grade): Strength {
  // FSRS has its own rule for a second look on the same day, which it expects as 0.
  const elapsedDays = elapsed < DAY / 2 ? 0 : elapsed / DAY
  const { stability, difficulty } = model.step({
    memoryState: before && { stability: before.stability, difficulty: before.difficulty },
    rating: RATINGS[grade],
    elapsedDays,
  })
  return { stability, difficulty }
}

/** Whole days until the next review, at least one. */
export function waitDays(strength: Strength): number {
  return Math.min(LONGEST_WAIT, model.nextInterval(strength, RETENTION))
}

export function isMemory(value: unknown): value is Memory {
  const v = value as Partial<Memory> | null
  const number = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
  return (
    typeof v === 'object' &&
    v !== null &&
    [v.at, v.due].every(number) &&
    (v.checked === undefined || number(v.checked)) &&
    (v.misses === undefined || number(v.misses)) &&
    number(v.stability) &&
    v.stability >= model.bounds.sMin &&
    number(v.difficulty) &&
    v.difficulty >= 1 &&
    v.difficulty <= 10
  )
}
