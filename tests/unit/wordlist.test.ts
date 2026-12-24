import { describe, expect, it } from 'vitest'
import { newTerm } from '../../src/lib/terms'
import { formatWordList, parseWordList } from '../../src/lib/wordlist'

describe('parseWordList', () => {
  it('finds columns by their headings', () => {
    const csv = 'status,Hint,Term,phrase\n3,"house, home",Casa,"La ""casa"" azul"\n'
    expect(parseWordList(csv, 'es')).toMatchObject([
      {
        id: 'es|casa',
        text: 'Casa',
        meaning: 'house, home',
        status: 3,
        context: 'La "casa" azul',
      },
    ])
  })

  it('reads a plain list of words and meanings', () => {
    const terms = parseWordList('por favor\tplease\r\ngato\tcat\r\n\r\n123\tnumber', 'es')
    expect(terms.map((t) => [t.parts, t.meaning])).toEqual([
      [['por', 'favor'], 'please'],
      [['gato'], 'cat'],
    ])
  })

  it('treats an unknown stage as a new word', () => {
    expect(parseWordList('term,status\nsol,99', 'es')[0]?.status).toBe(1)
  })
})

describe('formatWordList', () => {
  const term = newTerm({
    lang: 'es',
    text: 'casa',
    parts: ['casa'],
    status: 2,
    meaning: 'a "house"\nor home',
    note: 'x',
  })

  it('can be read back', () => {
    expect(parseWordList(formatWordList([term]), 'es')).toMatchObject([
      { text: 'casa', status: 2, meaning: 'a "house" or home', note: 'x' },
    ])
  })

  it('never writes a cell that a spreadsheet would run', () => {
    expect(formatWordList([{ ...term, meaning: '=HYPERLINK("x")' }])).toContain(`"'=HYPERLINK`)
  })
})
