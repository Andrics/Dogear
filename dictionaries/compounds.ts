// Works out the accent of Japanese compounds that no list has. The end of a compound decides
// where its pitch falls: every word with 的 at its end is flat, and those with 館 fall just
// before it. How an ending behaves is learned from the compounds whose accent is known, and an
// ending that isn't regular gives no answer.
import { beats } from '../src/lib/accents.ts'

/** A word and its reading in hiragana, as one text, so that it can be a key. */
export const pairOf = (word: string, kana: string) => `${word}|${kana}`
export const partsOf = (pair: string) => pair.split('|') as [word: string, kana: string]

/** How many compounds must share an ending, and how many of them must be said the same way. */
const ENOUGH = 3
const ALIKE = 0.8
/** An accent that fewer than one in ten of at least this many others have is a mistake. */
const MANY = 8
const RARE = 0.1

const KANJI = /^\p{Script=Han}+$/u
/** Counted things change their accent with the number. */
const NUMBER = /^[一二三四五六七八九十百千万何数両半]/
/** The pitch can't fall after these beats, so it falls one earlier. */
const WEAK_BEAT = /^[んーっいう]$/

interface Split {
  ending: string
  /** The reading of what comes before the ending. */
  before: string
}

export class Compounds {
  private readonly known: ReadonlyMap<string, number[]>
  private readonly words: { has(pair: string): boolean }
  /** For each ending, how often its compounds are said in each way. */
  private readonly endings = new Map<string, Map<string, number>>()

  /** `known` has the accents of pairs. `words` tells which pairs are words at all. */
  constructor(known: ReadonlyMap<string, number[]>, words: { has(pair: string): boolean }) {
    this.known = known
    this.words = words
    for (const [pair, [accent]] of known) {
      for (const { ending, before } of this.splits(pair)) {
        const ways = this.endings.get(ending) ?? new Map<string, number>()
        this.endings.set(ending, ways)
        const way = wayOf(accent as number, before)
        ways.set(way, (ways.get(way) ?? 0) + 1)
      }
    }
  }

  /** Cuts one kanji off the end, then two, where the part before is a word of its own. */
  private splits(pair: string): Split[] {
    const [word, kana] = partsOf(pair)
    const letters = [...word]
    if (letters.length < 3 || !KANJI.test(word) || NUMBER.test(word)) return []
    const found: Split[] = []
    for (let n = 1; n <= Math.min(2, letters.length - 2); n++) {
      const first = letters.slice(0, -n).join('')
      for (let i = 1; i < kana.length; i++) {
        const before = kana.slice(0, -i)
        if (!this.words.has(pairOf(first, before))) continue
        found.push({ ending: pairOf(letters.slice(-n).join(''), kana.slice(-i)), before })
        break
      }
    }
    return found
  }

  /** The likely accent of a compound, or undefined when there is no telling. */
  workOut(pair: string): number | undefined {
    for (const { ending, before } of this.splits(pair).reverse()) {
      const ways = [...(this.endings.get(ending) ?? [])]
      const all = ways.reduce((sum, [, n]) => sum + n, 0)
      const usual = ways.sort((a, b) => b[1] - a[1])[0]
      if (usual && all >= ENOUGH && usual[1] / all >= ALIKE) return accentOf(usual[0], before)
    }
    return this.fromSecondHalf(pair)
  }

  /**
   * Two words of two kanji keep the fall of the second one. One that is flat or falls at its
   * end behaves in several ways, so that gives no answer.
   */
  private fromSecondHalf(pair: string): number | undefined {
    const [word, kana] = partsOf(pair)
    const letters = [...word]
    if (letters.length !== 4 || !KANJI.test(word) || NUMBER.test(word)) return undefined
    const [first, second] = [letters.slice(0, 2).join(''), letters.slice(2).join('')]
    for (let i = 2; i < kana.length - 1; i++) {
      const [before, after] = [kana.slice(0, i), kana.slice(i)]
      const accent = this.known.get(pairOf(second, after))?.[0]
      if (accent === undefined || !this.words.has(pairOf(first, before))) continue
      const length = beats(after).length
      const regular = accent === 1 || (accent === 2 && length === 4)
      return regular ? beats(before).length + accent : undefined
    }
    return undefined
  }

  /** Whether hardly any other compound with this ending is said like this. */
  isOdd(pair: string): boolean {
    const [split] = this.splits(pair)
    const accent = this.known.get(pair)?.[0]
    if (!split || accent === undefined) return false
    const ways = this.endings.get(split.ending) ?? new Map<string, number>()
    const others = [...ways.values()].reduce((sum, n) => sum + n, 0) - 1
    const same = (ways.get(wayOf(accent, split.before)) ?? 1) - 1
    return others >= MANY && same / others <= RARE
  }
}

/** The last beat before the ending after which the pitch can fall. */
function joint(before: string): number {
  const all = beats(before)
  return all.length > 1 && WEAK_BEAT.test(all.at(-1) as string) ? all.length - 1 : all.length
}

/** Describes an accent by where the ending starts, so that compounds can be compared. */
function wayOf(accent: number, before: string): string {
  if (accent === 0) return 'flat'
  if (accent === joint(before)) return 'joint'
  return String(accent - beats(before).length)
}

function accentOf(way: string, before: string): number {
  if (way === 'flat') return 0
  return way === 'joint' ? joint(before) : beats(before).length + Number(way)
}
