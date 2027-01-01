import { describe, expect, it } from 'vitest'
import { addCompounds, pairsOf, readOpenJTalk, readUnidic } from '../../dictionaries/accents'
import { Compounds } from '../../dictionaries/compounds'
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

  it('says when an accent was worked out, and prefers one from a list', async () => {
    const stored: Record<string, StoredAccent[]> = {
      '?国民性': [['こくみんせい', 0]],
      市場: [['いちば', 1]],
      '?市場': [['しじょう', 0]],
    }
    const find = (word: string, reading?: string) =>
      accentsOf({ word, ...(reading && { reading }) }, async (key) => stored[key])
    expect(await find('国民性', 'こくみんせい')).toEqual([
      { kana: 'こくみんせい', accents: [0], likely: true },
    ])
    expect(await find('市場', 'いちば、しじょう')).toEqual([
      { kana: 'いちば', accents: [1] },
      { kana: 'しじょう', accents: [0], likely: true },
    ])
  })
})

describe('accents of compounds', () => {
  /** A line as Open JTalk has it: word, kind, base, kana and accent out of the beats. */
  const spoken = (word: string, kana: string, accent: string, kind = '一般', base = word) =>
    `${word},1,1,1,名詞,${kind},*,*,*,*,${base},${kana},${kana},${accent},C1`

  it('reads Open JTalk without the entries that are often wrong', () => {
    const found = readOpenJTalk(
      [
        spoken('図書館', 'トショカン', '2/4'),
        spoken('東京都', 'トウキョウト', '3/5', '固有名詞'),
        spoken('副', 'フクク', '0/3'),
        spoken('駅馬', 'エキ', '1/2'),
        spoken('青物', 'アオモノ', '4/4'),
        spoken('数え', 'カゾエ', '2/5'),
        spoken('食べた', 'タベタ', '1/3', '一般', '食べる'),
        spoken('見た目', 'ミタメ', '1/3'),
        spoken('見た目', 'ミタメ', '0/3'),
        '',
      ].join('\n'),
    )
    expect([...found]).toEqual([['図書館|としょかん', 2]])
  })

  const known = new Map<string, number[]>([
    ['目的的|もくてきてき', [0]],
    ['社会的|しゃかいてき', [0]],
    ['個人的|こじんてき', [0]],
    ['図書館|としょかん', [2]],
    ['水族館|すいぞくかん', [4]],
    ['美術館|びじゅつかん', [3]],
    ['番号|ばんごう', [3]],
    ['会社|かいしゃ', [0]],
    ['事件|じけん', [1]],
  ])
  const words = new Set(
    ['目的|もくてき', '社会|しゃかい', '個人|こじん', '印象|いんしょう', '図書|としょ'].concat(
      ['水族|すいぞく', '美術|びじゅつ', '資料|しりょう', '殺人|さつじん', '電話|でんわ'],
      ['一般|いっぱん', '三日|みっか'],
    ),
  )
  const compounds = new Compounds(known, { has: (pair) => words.has(pair) || known.has(pair) })

  it('works an accent out from words with the same ending', () => {
    expect(compounds.workOut('印象的|いんしょうてき')).toBe(0)
    // The pitch can't fall after the long beat before the ending, so it falls one earlier.
    expect(compounds.workOut('資料館|しりょうかん')).toBe(2)
  })

  it('keeps the fall of a second word, unless that is flat or at its end', () => {
    expect(compounds.workOut('殺人事件|さつじんじけん')).toBe(5)
    expect(compounds.workOut('電話番号|でんわばんごう')).toBeUndefined()
    expect(compounds.workOut('電話会社|でんわかいしゃ')).toBeUndefined()
  })

  it('gives no answer for numbers, unknown endings and words that are not compounds', () => {
    expect(compounds.workOut('三日的|みっかてき')).toBeUndefined()
    expect(compounds.workOut('印象派|いんしょうは')).toBeUndefined()
    expect(compounds.workOut('的|てき')).toBeUndefined()
  })

  it('adds lists first, then patterns, and nothing for words that look the same', () => {
    const entry = (word: string, kana: string) => ({
      kanji: [{ text: word, common: true, tags: [] }],
      kana: [{ text: kana, common: true, tags: [], appliesToKanji: ['*'] }],
      sense: [],
    })
    const wanted = pairsOf({
      words: [
        ...[...known.keys(), ...words].map((p) => entry(...(p.split('|') as [string, string]))),
        entry('印象的', 'いんしょうてき'),
        entry('資料館', 'しりょうかん'),
        entry('博物館', 'はくぶつかん'),
      ],
    })
    const all = new Map<string, StoredAccent[]>(
      [...known].map(([pair, accents]) => {
        const [word, kana] = pair.split('|') as [string, string]
        return [word, [[kana, ...accents]]]
      }),
    )
    const fromList = new Map([
      ['博物館|はくぶつかん', 4],
      ['図書館|としょかん', 0],
      ['資料館|しりょうかん', 1],
      ['映画館|えいがかん', 3],
    ])
    const count = addCompounds(all, fromList, wanted, new Set(['資料館|しりょうかん']))
    expect(count).toEqual({ found: 1, likely: 1 })
    expect(all.get('博物館')).toEqual([['はくぶつかん', 4]])
    expect(all.get('図書館')).toEqual([['としょかん', 2]])
    expect(all.get('?印象的')).toEqual([['いんしょうてき', 0]])
    expect(all.has('資料館') || all.has('?資料館') || all.has('映画館')).toBe(false)
  })

  it('leaves out an accent that no other word with the ending has', () => {
    const regular = Array.from({ length: 9 }, (_, i): [string, number[]] => [
      `${'東西南北春夏秋冬山'[i]}国語|${'あいうえおかきくけ'[i]}こくご`,
      [0],
    ])
    const odd = new Compounds(new Map([...regular, ['川国語|さこくご', [1]]]), {
      has: (pair) => /^.国\|.こく$/.test(pair),
    })
    expect(odd.isOdd('川国語|さこくご')).toBe(true)
    expect(odd.isOdd('東国語|あこくご')).toBe(false)
  })
})
