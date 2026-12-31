import { describe, expect, it } from 'vitest'
import { readUnidic } from '../../dictionaries/accents'
import { accentsOf, beats, fallInWords, isHigh, type StoredAccent } from '../../src/lib/accents'

/** A line as UniDic has it: kind, bending, word, kana and accent. */
function row(kind: string, word: string, kana: string, accent: string, bends = '*') {
  const [first, second = '*'] = kind.split('/')
  const columns = Array<string>(26).fill('*')
  return Object.assign(columns, {
    0: first,
    1: second,
    4: bends,
    10: word,
    18: kana,
    23: accent,
  })
}
const line = (kana: string, accent: number) =>
  beats(kana)
    .map((beat, i) => (isHigh(i + 1, accent) ? `(${beat})` : beat) + (i + 1 === accent ? '↘' : ''))
    .join('')

describe('pitch accents', () => {
  it('counts beats, not letters', () => {
    expect(beats('きょうしつ')).toEqual(['きょ', 'う', 'し', 'つ'])
    expect(beats('コンピューター')).toEqual(['コ', 'ン', 'ピュ', 'ー', 'タ', 'ー'])
    expect(beats('がっこう')).toEqual(['が', 'っ', 'こ', 'う'])
  })

  it('is high up to the fall, except for a first beat that comes before it', () => {
    expect(line('はし', 0)).toBe('は(し)')
    expect(line('はし', 1)).toBe('(は)↘し')
    expect(line('はし', 2)).toBe('は(し)↘')
    expect(line('たべる', 2)).toBe('た(べ)↘る')
    expect(fallInWords('たべる', 2)).toBe('falls after べ')
    expect(fallInWords('はし', 2)).toMatch(/after the word/)
    expect(fallInWords('はし', 0)).toMatch(/flat/)
  })

  it('keeps names, old forms and words that only look the same apart', () => {
    const words = readUnidic([
      row('名詞/普通名詞', '橋', 'ハシ', '2'),
      row('名詞/固有名詞', '橋', 'ハシ', '1'),
      row('名詞/固有名詞', '東京', 'トウキョウ', '0'),
      row('形容詞', '美味しい', 'オイシイ', '0,3', '形容詞'),
      row('動詞', '食ぶ', 'タブ', '2', '文語下二段-バ行'),
      row('名詞/普通名詞', 'はし', 'ハシ', '2'),
      row('名詞/普通名詞', 'はし', 'ハシ', '1'),
      row('名詞/普通名詞', 'はし', 'ハシ', '0'),
      row('名詞/普通名詞', '図', 'ズ', '*'),
    ])
    expect([...words]).toEqual([
      ['橋', [['はし', 2]]],
      ['東京', [['とうきょう', 0]]],
      ['美味しい', [['おいしい', 0, 3]]],
    ])
  })

  it('finds a word by its spelling and readings', async () => {
    const stored: Record<string, StoredAccent[]> = {
      市場: [
        ['しじょう', 0],
        ['いちば', 1],
      ],
      綺麗: [['きれい', 1]],
      テレビ: [['', 1]],
    }
    const find = (word: string, reading?: string) =>
      accentsOf({ word, ...(reading && { reading }) }, async (key) => stored[key])
    expect(await find('市場', 'いちば')).toEqual([{ kana: 'いちば', accents: [1] }])
    expect(await find('市場', 'いちば、しじょう')).toHaveLength(2)
    expect(await find('市場')).toHaveLength(2)
    // Usually written in kana, so the dictionary has the kanji second.
    expect(await find('きれい', '綺麗')).toEqual([{ kana: 'きれい', accents: [1] }])
    expect(await find('テレビ')).toEqual([{ kana: 'テレビ', accents: [1] }])
    expect(await find('市場', 'まちがい')).toEqual([])
  })
})
