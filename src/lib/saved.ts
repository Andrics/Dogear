// Finds saved words in Japanese, where the same text can be split in more than one way: with the
// downloaded word splitter 食べました is one word, and without it 食, べ, ま and した are four.
// Whatever a word was saved as has to keep its colour when the splitting changes.
import { hasKanji } from './morphemes.ts'
import { IGNORED, type Term } from './terms.ts'
import { type PhraseMatch, roughWords, type Token } from './text.ts'

const lettersOf = (term: Term) => term.parts.join('')

/** Ignored words don't need any more learning, so they count as further along than known ones. */
const stage = ({ status }: Term) => (status === IGNORED ? 6 : status)

/** Saved words by their stored form, which also knows them when they were split otherwise. */
export class SavedJapanese extends Map<string, Term> {
  private readonly letters = new Map<string, Term>()
  private readonly found = new Map<string, Term | undefined>()

  constructor(terms: Term[]) {
    super()
    for (const term of terms) {
      if (term.parts.length === 1) super.set(term.parts[0] as string, term)
      else this.letters.set(lettersOf(term), term)
    }
  }

  override get(norm: string): Term | undefined {
    const own = super.get(norm) ?? this.letters.get(norm)
    if (own) return own
    if (!this.found.has(norm)) this.found.set(norm, this.inPieces(norm))
    return this.found.get(norm)
  }

  override has(norm: string): boolean {
    return this.get(norm) !== undefined
  }

  /**
   * A word whose pieces were saved. The ones with kanji carry its meaning, so 食 is enough for
   * 食べました. The least known of them speaks for the whole.
   */
  private inPieces(norm: string): Term | undefined {
    const pieces = roughWords(norm, 'ja')
    if (pieces.length < 2) return undefined
    const main = pieces.filter(hasKanji)
    const saved = (main.length > 0 ? main : pieces).map((piece) => super.get(piece))
    if (!saved.every((term) => term !== undefined)) return undefined
    return saved.reduce((least, term) => (stage(term) < stage(least) ? term : least))
  }
}

/**
 * The parts under which a selection was saved, or the ones it has when it wasn't. Changing the
 * saved word then changes that one, instead of adding a second.
 */
export function savedParts(
  parts: string[],
  saved: { words: Map<string, Term>; phrases: unknown },
): string[] {
  if (!(saved.phrases instanceof JapaneseRuns)) return parts
  const [only] = parts
  const term =
    parts.length === 1 && only ? saved.words.get(only) : saved.phrases.get(parts.join(''))
  return term?.parts ?? parts
}

/** Saved words and phrases by their letters, wherever the words in the text begin and end. */
export class JapaneseRuns {
  private readonly letters = new Map<string, Term>()
  private longest = 0

  constructor(terms: Term[]) {
    for (const term of terms) {
      const letters = lettersOf(term)
      // One that was saved as a single word comes first.
      if (this.letters.get(letters)?.parts.length === 1) continue
      this.letters.set(letters, term)
      this.longest = Math.max(this.longest, letters.length)
    }
  }

  get(letters: string): Term | undefined {
    return this.letters.get(letters)
  }

  /** The longest one wins at each word, and they never overlap. */
  find(tokens: Token[]): PhraseMatch<Term>[] {
    const matches: PhraseMatch<Term>[] = []
    for (let start = 0; start < tokens.length; ) {
      let letters = ''
      let best: PhraseMatch<Term> | null = null
      for (let i = start; i < tokens.length && letters.length < this.longest; i++) {
        const { norm, text } = tokens[i] as Token
        if (norm === null) {
          if (letters && /^\s*$/.test(text)) continue
          break
        }
        letters += norm
        const phrase = this.letters.get(letters)
        // はな is a word, but は and な next to each other are hardly ever that word.
        const chance = i > start && phrase?.parts.length === 1 && letters.length < 4
        if (phrase && !(chance && !hasKanji(letters))) best = { start, end: i + 1, phrase }
      }
      if (best) matches.push(best)
      start = best?.end ?? start + 1
    }
    return matches
  }
}
