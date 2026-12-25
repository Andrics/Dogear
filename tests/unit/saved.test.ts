import { afterEach, describe, expect, it } from 'vitest'
import { JapaneseRuns, SavedJapanese, savedParts } from '../../src/lib/saved'
import { newTerm, type Status } from '../../src/lib/terms'
import {
  findPhrases,
  forgetPrepared,
  parseText,
  remember,
  roughWords,
  sentencesOf,
  tokenize,
  tokensOf,
  wordsOf,
} from '../../src/lib/text'

const term = (parts: string[], status: Status = 1) =>
  newTerm({ lang: 'ja', text: parts.join(''), parts, status })
const TEXT = '寿司を食べました。'
const split = () =>
  remember([
    [
      TEXT,
      tokensOf(
        ['寿司', 'を', '食べました', '。'].map((text) => ({ text })),
        'ja',
      ),
    ],
  ])
afterEach(forgetPrepared)

describe('prepared sentences', () => {
  it('are used in place of what the browser finds', () => {
    expect(wordsOf(TEXT, 'ja')).not.toContain('食べました')
    split()
    expect(wordsOf(TEXT, 'ja')).toEqual(['寿司', 'を', '食べました'])
    expect(parseText(TEXT, 'ja')[0]?.sentences[0]?.words).toBe(3)
    expect(roughWords(TEXT, 'ja')).not.toContain('食べました')
  })

  it('are asked for exactly as a lesson needs them', () => {
    const text = `${TEXT}本 です。 はい。\n\n${TEXT}`
    const asked = sentencesOf(text, 'ja')
    expect(new Set(asked).size).toBe(asked.length)
    remember(asked.map((s) => [s, [{ text: s, norm: 'x' }]]))
    const words = parseText(text, 'ja').flatMap((p) => p.sentences.flatMap((s) => s.tokens))
    expect(words.every((t) => t.norm === 'x')).toBe(true)
  })

  it('join spaces and punctuation, and keep readings', () => {
    const words = [{ text: '本', romaji: 'hon' }, { text: ' ' }, { text: '。' }]
    expect(tokensOf(words, 'ja')).toEqual([
      { text: '本', romaji: 'hon', norm: '本' },
      { text: ' 。', norm: null },
    ])
  })
})

describe('words saved before the splitting changed', () => {
  it('finds a phrase of pieces that is one word now', () => {
    const old = term(roughWords('食べました', 'ja'), 3)
    expect(old.parts.length).toBeGreaterThan(1)
    expect(new SavedJapanese([old]).get('食べました')).toBe(old)
  })

  it('finds the piece that carries the meaning', () => {
    const [stem = ''] = roughWords('食べました', 'ja')
    const old = term([stem], 2)
    const words = new SavedJapanese([old])
    expect(words.get('食べました')).toBe(old)
    expect(words.has('飲みました')).toBe(false)
    // A word of its own always comes first.
    const own = term(['食べました'], 5)
    expect(new SavedJapanese([old, own]).get('食べました')).toBe(own)
  })

  it('takes the least known of several pieces, and needs all of them', () => {
    const pieces = roughWords('していました', 'ja')
    expect(pieces.length).toBeGreaterThan(1)
    const terms = pieces.map((p, i) => term([p], i === 1 ? 2 : 5))
    expect(new SavedJapanese(terms).get('していました')).toBe(terms[1])
    expect(new SavedJapanese(terms.slice(1)).get('していました')).toBeUndefined()
  })

  it('finds a whole word where the text has it in pieces', () => {
    const whole = term(['食べました'])
    const tokens = tokenize(TEXT, 'ja')
    const [match] = findPhrases(tokens, new JapaneseRuns([whole]))
    expect(match?.phrase).toBe(whole)
    const found = tokens.slice(match?.start, match?.end).map((t) => t.text)
    expect(found.join('')).toBe('食べました')
  })

  it('finds a phrase whatever its words are now', () => {
    split()
    const old = term(['寿司', 'を', '食', 'べ', 'まし', 'た'])
    const found = findPhrases(tokenize(TEXT, 'ja'), new JapaneseRuns([old]))
    expect(found).toEqual([{ start: 0, end: 3, phrase: old }])
  })

  it("doesn't take short kana next to each other for a word", () => {
    const tokens = ['花', 'は', 'な'].map((text) => ({ text, norm: text }))
    expect(new JapaneseRuns([term(['はな'])]).find(tokens)).toEqual([])
  })

  it('changes the saved word instead of adding another', () => {
    const [stem = ''] = roughWords('食べました', 'ja')
    const terms = [term([stem]), term(['東京', '駅'])]
    const saved = { words: new SavedJapanese(terms), phrases: new JapaneseRuns(terms) }
    expect(savedParts(['食べました'], saved)).toEqual([stem])
    expect(savedParts(['東京駅'], saved)).toEqual(['東京', '駅'])
    expect(savedParts(['本'], saved)).toEqual(['本'])
    expect(savedParts(['を', '食べました'], saved)).toEqual(['を', '食べました'])
  })
})
