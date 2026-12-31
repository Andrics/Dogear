import { describe, expect, it } from 'vitest'
import { CHECKS, packForms, readForms } from '../../dictionaries/forms'
import { openDictionary, unpackBlock } from '../../src/lib/dictfile'
import { basesOf, countBases, groupingOf, type StoredForm } from '../../src/lib/forms'
import { LANGUAGES } from '../../src/lib/languages'
import { baseOf, type Morpheme } from '../../src/lib/morphemes'
import { countKnown, knownWords, newTerm, type Status } from '../../src/lib/terms'

const LIST = 'goes\tgo\nwent\tgo\ngone\tgo\nbetter\tgood\n'

/** Opens a packed list the way the app does, and notes which blocks are read. */
function open(source: string, lang: string) {
  const { header, blocks } = openDictionary(packForms(lang, readForms(source, lang)))
  const read: number[] = []
  const bases = (words: string[]) =>
    basesOf(
      words,
      lang,
      header.blocks.map(([key]) => key),
      async (n) => {
        read.push(n)
        return unpackBlock<StoredForm>(blocks[n] as Uint8Array)
      },
    )
  return { bases, read, blocks }
}

describe('counting forms as one word', () => {
  it('puts forms together, and leaves other words alone', async () => {
    const words = ['go', 'went', 'goes', 'teacher', 'aardvark', 'zebra']
    const { bases } = open(LIST, 'en')
    expect(countBases(words, await bases(words))).toBe(4)
  })

  it('counts a word whose other forms are not known', async () => {
    const { bases } = open(LIST, 'en')
    expect(countBases(['went', 'better'], await bases(['went', 'better']))).toBe(2)
    expect(countBases([], await bases([]))).toBe(0)
  })

  it('knows words with stress marks that lists leave out', async () => {
    const { bases } = open('собаку\tсобака\n', 'ru')
    const words = ['соба́ку', 'собака']
    expect(countBases(words, await bases(words))).toBe(1)
  })

  it('reads each block of a long list at most once', async () => {
    const forms = Array.from({ length: 9000 }, (_, i) => `form${i}\tbase${i % 3000}`)
    const { bases, read, blocks } = open(forms.join('\n'), 'es')
    expect(blocks.length).toBeGreaterThan(2)
    const words = Array.from({ length: 9000 }, (_, i) => `form${i}`)
    expect(countBases(words, await bases(words))).toBe(3000)
    expect(read.length).toBe(new Set(read).size)
  })

  it('only counts single words that are known', () => {
    const term = (text: string, status: Status) =>
      newTerm({ lang: 'en', text, parts: text.split(' '), status })
    const terms = [term('go', 5), term('went', 5), term('goes', 3), term('good morning', 5)]
    expect(knownWords(terms)).toEqual(['go', 'went'])
    expect(countKnown(terms)).toBe(2)
  })
})

describe('groupingOf', () => {
  it('has something to try out for each language with a list, and only for those', () => {
    const listed = LANGUAGES.map((l) => l.code).filter((code) => groupingOf(code) === 'list')
    expect(Object.keys(CHECKS).sort()).toEqual(listed.sort())
  })

  it('makes no promise where it would go wrong', () => {
    for (const lang of ['ar', 'he', 'ko', 'la']) expect(groupingOf(lang)).toBe('unsure')
    expect(groupingOf('zh')).toBe('formless')
    expect(groupingOf('ja')).toBe('splitter')
  })
})

describe('baseOf', () => {
  const piece = (line: string): Morpheme => {
    const [surface = '', details = ''] = line.split(' ')
    return { surface, details: details.split(',') }
  }
  const TABE = piece('食べ 動詞,自立,*,*,一段,連用形,食べる,タベ,タベ')
  const MASHI = piece('まし 助動詞,*,*,*,特殊・マス,連用形,ます,マシ,マシ')
  const TA = piece('た 助動詞,*,*,*,特殊・タ,基本形,た,タ,タ')
  const HON = piece('本 名詞,一般,*,*,*,*,本,ホン,ホン')

  it('finds the form a dictionary lists of a bent word', () => {
    expect(baseOf('食べました', [TABE, MASHI, TA])).toBe('食べる')
  })

  it('leaves nouns, unknown words and several words as they are', () => {
    expect(baseOf('本', [HON])).toBe('本')
    expect(baseOf('本食べ', [HON, TABE])).toBe('本食べ')
    expect(baseOf('食べ本', [TABE, HON])).toBe('食べ本')
    expect(baseOf('ググれ', [piece('ググれ 動詞,自立,*,*,一段,命令形,*')])).toBe('ググれ')
  })
})
