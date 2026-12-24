import { describe, expect, it } from 'vitest'
import { STARTER_LANGUAGES, starterLessons } from '../../src/data/starters'
import {
  findPhrases,
  normalizeWord,
  pageOf,
  paginate,
  parseText,
  tokenize,
  wordsOf,
} from '../../src/lib/text'

describe('tokenize', () => {
  it('keeps every character of the original', () => {
    const text = '¿Qué tal, señor? «Bien» — 3.5 años… ok!'
    expect(
      tokenize(text, 'es')
        .map((t) => t.text)
        .join(''),
    ).toBe(text)
  })

  it('ignores case, numbers and punctuation', () => {
    expect(wordsOf('Hoy, HOY: 25 veces.', 'es')).toEqual(['hoy', 'hoy', 'veces'])
  })

  it('splits elided articles but not fixed words in French', () => {
    expect(wordsOf("L'homme qu'elle voit aujourd'hui", 'fr')).toEqual([
      "l'",
      'homme',
      "qu'",
      'elle',
      'voit',
      "aujourd'hui",
    ])
  })

  it('treats curly and straight apostrophes the same', () => {
    expect(wordsOf('l’amico', 'it')).toEqual(wordsOf("l'amico", 'it'))
    expect(wordsOf('don’t', 'en')).toEqual(["don't"])
  })

  it('finds words in languages without spaces', () => {
    expect(wordsOf('我喜欢看书。', 'zh')).toContain('喜欢')
    expect(wordsOf('本を読みます。', 'ja')[0]).toBe('本')
  })

  it('uses the casing rules of the language', () => {
    expect(normalizeWord('ISPARTA', 'tr')).toBe('ısparta')
  })
})

describe('parseText', () => {
  it('numbers sentences across paragraphs', () => {
    const paragraphs = parseText('Uno. Dos.\n\nTres.', 'es')
    expect(paragraphs.map((p) => p.sentences.map((s) => [s.index, s.text]))).toEqual([
      [
        [0, 'Uno.'],
        [1, 'Dos.'],
      ],
      [[2, 'Tres.']],
    ])
  })

  it('does not end a sentence after a title', () => {
    expect(parseText('El Sr. López llega. Todos ríen.', 'es')[0]?.sentences).toHaveLength(2)
  })

  it('gives nothing for blank text', () => {
    expect(parseText(' \n \n', 'es')).toEqual([])
  })
})

describe('paginate', () => {
  const text = Array.from({ length: 40 }, (_, i) => `Esta es la frase ${i} aquí.`).join(' ')

  it('covers every sentence once, in order', () => {
    const pages = paginate(parseText(text, 'es'), 23)
    const seen = pages.flatMap((p) => p.paragraphs.flatMap((q) => q.sentences.map((s) => s.index)))
    expect(seen).toEqual(Array.from({ length: 40 }, (_, i) => i))
    expect(pages.length).toBeGreaterThan(5)
    for (const page of pages) expect(page.words).toBeLessThanOrEqual(23)
  })

  it('gives a long sentence its own page instead of dropping it', () => {
    const pages = paginate(parseText('Uno dos tres cuatro cinco. Seis.', 'es'), 2)
    expect(pages.map((p) => [p.start, p.end])).toEqual([
      [0, 1],
      [1, 2],
    ])
  })

  it('finds the page of a sentence', () => {
    const pages = paginate(parseText(text, 'es'), 23)
    expect(pageOf(pages, 0)).toBe(0)
    expect(pageOf(pages, pages[2]?.start as number)).toBe(2)
    expect(pageOf(pages, 999)).toBe(pages.length - 1)
  })
})

describe('findPhrases', () => {
  const index = (...phrases: string[][]) => {
    const map = new Map<string, { parts: string[] }[]>()
    for (const parts of phrases) {
      const first = parts[0] as string
      map.set(first, [...(map.get(first) ?? []), { parts }])
    }
    return map
  }

  it('prefers the longest phrase', () => {
    const tokens = tokenize('Sin embargo de eso, nada.', 'es')
    const found = findPhrases(tokens, index(['sin', 'embargo'], ['sin', 'embargo', 'de']))
    expect(found).toHaveLength(1)
    expect(found[0]?.phrase.parts).toHaveLength(3)
  })

  it('does not reach across a comma', () => {
    const phrases = index(['por', 'favor'])
    expect(findPhrases(tokenize('por, favor', 'es'), phrases)).toHaveLength(0)
    expect(findPhrases(tokenize('por favor', 'es'), phrases)).toHaveLength(1)
  })
})

describe('starter lessons', () => {
  it.each(STARTER_LANGUAGES)('has one translation for each sentence in %s', (lang) => {
    const [lesson] = starterLessons(lang)
    expect(lesson?.sentences).toBe(15)
    expect(lesson?.translations).toHaveLength(15)
  })
})
