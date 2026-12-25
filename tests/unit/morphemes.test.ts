import { describe, expect, it } from 'vitest'
import { type Morpheme, romajiOf, rubyOf, wordsFrom } from '../../src/lib/morphemes'

/** Pieces as the analyser gives them: surface, then the nine details of IPADIC. */
const pieces = (...lines: string[]): Morpheme[] =>
  lines.map((line) => {
    const [surface = '', details = ''] = line.split(' ')
    return { surface, details: details.split(',') }
  })

const TABE = '食べ 動詞,自立,*,*,一段,連用形,食べる,タベ,タベ'
const MASHI = 'まし 助動詞,*,*,*,特殊・マス,連用形,ます,マシ,マシ'
const TA = 'た 助動詞,*,*,*,特殊・タ,基本形,た,タ,タ'
const TE = 'て 助詞,接続助詞,*,*,*,*,て,テ,テ'
const STOP = '。 記号,句点,*,*,*,*,。,。,。'
const words = (text: string, ...lines: string[]) => wordsFrom(text, pieces(...lines))

describe('wordsFrom', () => {
  it('keeps a verb together with its endings', () => {
    expect(
      words(
        '寿司を食べました。',
        '寿司 名詞,一般,*,*,*,*,寿司,スシ,スシ',
        'を 助詞,格助詞,一般,*,*,*,を,ヲ,ヲ',
        TABE,
        MASHI,
        TA,
        STOP,
      ),
    ).toEqual([
      { text: '寿司', ruby: [['寿司', 'すし']], romaji: 'sushi' },
      { text: 'を', romaji: 'o' },
      { text: '食べました', ruby: [['食', 'た'], ['べました']], romaji: 'tabemashita' },
      { text: '。' },
    ])
  })

  it('joins いる after て, but leaves verbs with a meaning of their own', () => {
    const iru = 'いる 動詞,非自立,*,*,一段,基本形,いる,イル,イル'
    const miru = 'みる 動詞,非自立,*,*,一段,基本形,みる,ミル,ミル'
    expect(words('食べている', TABE, TE, iru).map((w) => w.text)).toEqual(['食べている'])
    expect(words('食べてみる', TABE, TE, miru).map((w) => w.text)).toEqual(['食べて', 'みる'])
  })

  it('keeps です apart from the noun before it, and in one piece itself', () => {
    const found = words(
      '本でした',
      '本 名詞,一般,*,*,*,*,本,ホン,ホン',
      'でし 助動詞,*,*,*,特殊・デス,連用形,です,デシ,デシ',
      TA,
    )
    expect(found.map((w) => w.text)).toEqual(['本', 'でした'])
  })

  it('writes particles the way they sound, and long vowels with a line', () => {
    const found = words(
      '東京は',
      '東京 名詞,固有名詞,地域,一般,*,*,東京,トウキョウ,トーキョー',
      'は 助詞,係助詞,*,*,*,*,は,ハ,ワ',
    )
    expect(found.map((w) => w.romaji)).toEqual(['tōkyō', 'wa'])
    expect(
      words('先生', '先生 名詞,一般,*,*,*,*,先生,センセイ,センセー').map((w) => w.romaji),
    ).toEqual(['sensei'])
    const small = '小さな 連体詞,*,*,*,*,*,小さな,チイサナ,チーサナ'
    expect(words('小さな', small).map((w) => w.romaji)).toEqual(['chiisana'])
    expect(
      words(
        'でしょう',
        'でしょ 助動詞,*,*,*,特殊・デス,未然形,です,デショ,デショ',
        'う 助動詞,*,*,*,不変化型,基本形,う,ウ,ウ',
      ),
    ).toEqual([{ text: 'でしょう', romaji: 'deshō' }])
  })

  it('keeps spaces, and gives no reading to what the dictionary lacks', () => {
    const found = words(' 鑫 ABC', '鑫 名詞,一般,*,*,*,*,*', 'ABC 名詞,固有名詞,組織,*,*,*,*')
    expect(found).toEqual([{ text: ' ' }, { text: '鑫' }, { text: ' ' }, { text: 'ABC' }])
  })

  it('reads unknown words in kana from their letters', () => {
    expect(words('ググっ', 'ググっ 名詞,一般,*,*,*,*,*')).toEqual([
      { text: 'ググっ', romaji: 'gugu' },
    ])
  })

  it('refuses pieces that are not in the text', () => {
    expect(() => words('本', TABE)).toThrow()
  })
})

describe('rubyOf', () => {
  it.each([
    ['取り引き', 'トリヒキ', [['取', 'と'], ['り'], ['引', 'ひ'], ['き']]],
    ['お茶', 'オチャ', [['お'], ['茶', 'ちゃ']]],
    ['消しゴム', 'ケシゴム', [['消', 'け'], ['しゴム']]],
    ['人々', 'ヒトビト', [['人々', 'ひとびと']]],
    ['これ', 'コレ', [['これ']]],
    // When the kana don't fit, the whole word gets the reading.
    ['読み', 'ドク', [['読み', 'どく']]],
  ])('%s read %s', (text, reading, ruby) => {
    expect(rubyOf(text, reading)).toEqual(ruby)
  })
})

describe('romajiOf', () => {
  it.each([
    ['キッテ', 'kitte'],
    ['ザッシ', 'zasshi'],
    ['マッチャ', 'matcha'],
    ['ホンヤ', "hon'ya"],
    ['ゼンイン', "zen'in"],
    ['コンニチワ', 'konnichiwa'],
    ['パーティー', 'pātī'],
    ['ジョン', 'jon'],
    ['シャツ', 'shatsu'],
    ['リョコー', 'ryokō'],
    ['ファン', 'fan'],
    ['ウィ', 'wi'],
    ['オーキイ', 'ōkii'],
    ['、', ''],
  ])('%s is %s', (kana, romaji) => {
    expect(romajiOf(kana)).toBe(romaji)
  })
})
