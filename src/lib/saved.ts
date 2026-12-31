// Finds saved words in Japanese and Chinese. In Chinese a word can be written with simplified or
// traditional characters, and is the same word. In Japanese the same text can be split in more than
// one way: with the downloaded word splitter 食べました is one word, and without it 食, べ, ま and した are four.
// Whatever a word was saved as has to keep its colour when the splitting changes.
import { madeWords, recuts } from './cuts.ts'
import { foldHanzi } from './hanzi.ts'
import { hasKanji } from './morphemes.ts'
import { IGNORED, type Term } from './terms.ts'
import {
  findPhrases,
  type PhraseMatch,
  type Phrases,
  roughTokens,
  roughWords,
  type Token,
} from './text.ts'

const lettersOf = (term: Term) => term.parts.join('')

/** Ignored words don't need any more learning, so they count as further along than known ones. */
const stage = ({ status }: Term) => (status === IGNORED ? 6 : status)

/** Saved words by their stored form, which also knows them when they were split otherwise. */
export class SavedJapanese extends Map<string, Term> {
  private readonly letters = new Map<string, Term>()
  private readonly found = new Map<string, Term | undefined>()
  /** Words that the person joined or split. */
  private readonly made = madeWords('ja')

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
    // Knowing 東京 and 都 says nothing about 東京都, when someone made that a word of its own.
    if (this.made.has(norm) && main.length !== 1) return undefined
    const saved = (main.length > 0 ? main : pieces).map((piece) => super.get(piece))
    if (!saved.every((term) => term !== undefined)) return undefined
    return saved.reduce(leastKnown)
  }
}

/** The least known one speaks for all of them. */
const leastKnown = (a: Term, b: Term) => (stage(b) < stage(a) ? b : a)

/**
 * Saved words by their stored form, which also knows them in the other characters: whoever
 * learned 学生 knows 學生. One that was saved as it's written in the text comes first.
 */
export class SavedChinese extends Map<string, Term> {
  private readonly folded = new Map<string, Term>()
  private readonly found = new Map<string, Term | undefined>()

  constructor(terms: Term[]) {
    super()
    for (const term of terms) {
      if (term.parts.length === 1) super.set(term.parts[0] as string, term)
      const key = foldHanzi(lettersOf(term))
      const there = this.folded.get(key)
      this.folded.set(key, there ? leastKnown(there, term) : term)
    }
  }

  override get(norm: string): Term | undefined {
    const own = super.get(norm)
    if (own) return own
    if (!this.found.has(norm)) this.found.set(norm, this.folded.get(foldHanzi(norm)))
    return this.found.get(norm)
  }

  override has(norm: string): boolean {
    return this.get(norm) !== undefined
  }
}

/**
 * The parts under which a selection was saved, or the ones it has when it wasn't. Changing the
 * saved word then changes that one, instead of adding a second.
 */
export function savedParts(
  parts: string[],
  saved: { words: Map<string, Term>; phrases: unknown; recut?: Map<string, Term> },
): string[] {
  if (saved.recut) return saved.recut.get(parts.join(' '))?.parts ?? parts
  if (!(saved.phrases instanceof SavedRuns)) return parts
  const [only] = parts
  const term =
    parts.length === 1 && only ? saved.words.get(only) : saved.phrases.get(parts.join(''))
  return term?.parts ?? parts
}

/** Saved words and phrases by their letters, wherever the words in the text begin and end. */
export class SavedRuns {
  private readonly letters = new Map<string, Term>()
  private longest = 0
  /** Makes the ways to write a word the same, always with as many letters. */
  private readonly fold: (letters: string) => string

  constructor(terms: Term[], fold = (letters: string) => letters) {
    this.fold = fold
    for (const term of terms) {
      const letters = fold(lettersOf(term))
      // One that was saved as a single word comes first.
      if (this.letters.get(letters)?.parts.length === 1) continue
      this.letters.set(letters, term)
      this.longest = Math.max(this.longest, letters.length)
    }
  }

  get(letters: string): Term | undefined {
    return this.letters.get(this.fold(letters))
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
        const phrase = this.get(letters)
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

/**
 * Saved words and phrases of languages with spaces, which also knows the ones that corrections cut
 * differently now: whoever saved aujourd'hui still sees it when the text has it as two words.
 */
export function savedWords(terms: Term[], lang: string) {
  const words = new Map<string, Term>()
  const phrases = new Map<string, Term[]>()
  /** Saved words by the parts they have now. */
  const recut = new Map<string, Term>()
  const moved: { parts: string[]; term: Term }[] = []
  const own = new Set<string>()
  for (const term of terms) {
    const first = term.parts[0] as string
    own.add(term.parts.join(' '))
    if (term.parts.length === 1) words.set(first, term)
    else phrases.set(first, [...(phrases.get(first) ?? []), term])
    for (const tokens of recuts(roughTokens(term.text, lang), lang)) {
      moved.push({ parts: tokens.flatMap((t) => (t.norm ? [t.norm] : [])), term })
    }
  }
  if (moved.length === 0) return { words, phrases }

  const others = new Map<string, { parts: string[]; term: Term }[]>()
  for (const { parts, term } of moved) {
    const key = parts.join(' ')
    const first = parts[0]
    if (!first || own.has(key) || recut.has(key)) continue
    recut.set(key, term)
    if (parts.length === 1) words.set(first, term)
    else others.set(first, [...(others.get(first) ?? []), { parts, term }])
  }
  for (const [first, saved] of phrases) {
    const both = [
      ...saved.map((term) => ({ parts: term.parts, term })),
      ...(others.get(first) ?? []),
    ]
    others.set(first, both)
  }
  const all: Phrases<Term> = {
    find: (tokens) =>
      findPhrases(tokens, others).map(({ start, end, phrase }) => ({
        start,
        end,
        phrase: phrase.term,
      })),
  }
  return { words, phrases: all, recut }
}
