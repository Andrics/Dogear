import { beforeAll, describe, expect, it } from 'vitest'
import { convert, fold, readingsOf, zhuyin } from '../../src/lib/chinese'
import { hanzi, loadHanzi } from '../../src/lib/hanzi'
import { check } from '../../src/lib/review'
import { SavedChinese, SavedRuns, savedParts } from '../../src/lib/saved'
import { readAloud, zhuyinOf } from '../../src/lib/spoken'
import { newTerm, type Status } from '../../src/lib/terms'
import { findPhrases, tokenize } from '../../src/lib/text'
import { dress } from '../../src/look'

beforeAll(loadHanzi)

const term = (parts: string[], status: Status = 1) =>
  newTerm({ lang: 'zh', text: parts.join(''), parts, status })
const read = (text: string) => readingsOf(tokenize(text, 'zh')).filter(Boolean).join(' ')

describe('characters', () => {
  it.each([
    ['皇后在后面吃面条', '皇后在後面吃麵條'],
    ['他的头发很干净', '他的頭髮很乾淨'],
    ['这只猫只有三只脚', '這隻貓只有三隻腳'],
    ['我看着台湾的著名作家', '我看著臺灣的著名作家'],
  ])('%s is %s', (simplified, traditional) => {
    expect(convert(simplified, 'traditional')).toBe(traditional)
    expect(convert(traditional, 'simplified')).toBe(simplified)
  })

  it('stay when they are already the ones asked for', () => {
    for (const text of ['皇后在後面吃麵條', '公里', 'Hola 123', '他發現頭髮']) {
      expect(convert(text, 'traditional')).toBe(text)
    }
    for (const text of ['皇后在后面', '著名的著作']) {
      expect(convert(text, 'simplified')).toBe(text)
    }
  })

  it('never change how many there are', () => {
    for (let code = 0x4e00; code < 0xa000; code++) {
      const character = String.fromCodePoint(code)
      const all = [fold(character), convert(character, 'traditional')]
      expect(all.map((c) => [...c].length)).toEqual([1, 1])
    }
  })
})

describe('pinyin', () => {
  it.each([
    ['他长大了，头发很长。', 'tā zhǎng dà le tóu fa hěn cháng'],
    ['她的頭髮很長，他長大了。', 'tā de tóu fa hěn cháng tā zhǎng dà le'],
    ['银行里的行人', 'yín háng lǐ de xíng rén'],
    ['他慢慢地走在地上。', 'tā màn màn de zǒu zài dì shàng'],
    ['他高兴地说，这块地很大。', 'tā gāo xìng de shuō zhè kuài dì hěn dà'],
    ['我得走了，他跑得很快。', 'wǒ děi zǒu le tā pǎo de hěn kuài'],
    ['所以得去', 'suǒ yǐ děi qù'],
    ['听得到，得到了', 'tīng de dào dé dào le'],
    ['不得不取得成功', 'bù dé bù qǔ dé chéng gōng'],
    ['女儿在哪儿玩儿', 'nǚ ér zài nǎ r wán r'],
    ['背着书包看著我', 'bēi zhe shū bāo kàn zhe wǒ'],
  ])('%s is %s', (text, pinyin) => {
    expect(read(text)).toBe(pinyin)
  })

  it('leaves out what is not Chinese', () => {
    const tokens = tokenize('1.5个 ABC！', 'zh')
    expect(readingsOf(tokens).filter(Boolean)).toEqual(['gè'])
    expect(readingsOf(tokens)).toHaveLength(9)
  })
})

describe('zhuyin', () => {
  it.each([
    ['xué sheng', 'ㄒㄩㄝˊ ˙ㄕㄥ'],
    ['nǐ hǎo', 'ㄋㄧˇ ㄏㄠˇ'],
    ['Zhōng wén', 'ㄓㄨㄥ ㄨㄣˊ'],
    ['zhī shi', 'ㄓ ˙ㄕ'],
    ['lǜ sè', 'ㄌㄩˋ ㄙㄜˋ'],
    ['jú yuàn quán', 'ㄐㄩˊ ㄩㄢˋ ㄑㄩㄢˊ'],
    ['yǒu yòng', 'ㄧㄡˇ ㄩㄥˋ'],
    ['duì liù wèi', 'ㄉㄨㄟˋ ㄌㄧㄡˋ ㄨㄟˋ'],
    ['ér wán r', 'ㄦˊ ㄨㄢˊ ㄦ'],
    ['T xù, 3', 'T ㄒㄩˋ, 3'],
  ])('%s is %s', (pinyin, expected) => {
    expect(zhuyin(pinyin)).toBe(expected)
  })

  it('knows every syllable that Chinese characters have', () => {
    const missing = new Set<string>()
    for (let code = 0x4e00; code < 0xa000; code++) {
      const [syllable = ''] = readingsOf([{ text: String.fromCodePoint(code), norm: 'x' }])
      if (syllable && /[a-z]/.test(zhuyin(syllable).normalize('NFD'))) missing.add(syllable)
    }
    // Sounds like "hm", which zhuyin has no letters for.
    expect([...missing].filter((s) => /[aeiouü]/.test(s.normalize('NFD')))).toEqual([])
  })
})

describe('zhuyin of Taiwan', () => {
  const say = (text: string) => readAloud(tokenize(text, 'zh'), 'zhuyin').filter(Boolean).join(' ')
  it.each([
    ['垃圾', 'ㄌㄜˋ ㄙㄜˋ'],
    ['星期', 'ㄒㄧㄥ ㄑㄧˊ'],
    ['危險', 'ㄨㄟˊ ㄒㄧㄢˇ'],
    ['法國企業', 'ㄈㄚˋ ㄍㄨㄛˊ ㄑㄧˋ ㄧㄝˋ'],
    ['朋友', 'ㄆㄥˊ ㄧㄡˇ'],
    ['我和你', 'ㄨㄛˇ ㄏㄢˋ ㄋㄧˇ'],
    ['和平', 'ㄏㄜˊ ㄆㄧㄥˊ'],
    ['為了研究', 'ㄨㄟˋ ˙ㄌㄜ ㄧㄢˊ ㄐㄧㄡˋ'],
    ['這隻貓', 'ㄓㄜˋ ㄓ ㄇㄠ'],
    ['他跑得很快', 'ㄊㄚ ㄆㄠˇ ˙ㄉㄜ ㄏㄣˇ ㄎㄨㄞˋ'],
    ['我覺得', 'ㄨㄛˇ ㄐㄩㄝˊ ˙ㄉㄜ'],
    ['我們的桌子', 'ㄨㄛˇ ˙ㄇㄣ ˙ㄉㄜ ㄓㄨㄛ ˙ㄗ'],
  ])('%s is %s', (text, expected) => {
    expect(say(text)).toBe(expected)
    expect(say(convert(text, 'simplified'))).toBe(expected)
  })

  it('leaves pinyin as it is on the mainland', () => {
    expect(readAloud(tokenize('垃圾', 'zh'), 'pinyin')).toEqual(['lā', 'jī'])
  })

  it('is used for what the dictionary says too', () => {
    expect(zhuyinOf('垃圾', 'lā jī')).toBe('ㄌㄜˋ ㄙㄜˋ')
    expect(zhuyinOf('和', 'hé')).toBe('ㄏㄜˊ')
    expect(zhuyinOf('和', 'huó')).toBe('ㄏㄨㄛˊ')
    expect(zhuyinOf('A片', 'A piàn')).toBe('A ㄆㄧㄢˋ')
  })
})

describe('saved Chinese words', () => {
  it('are known in both kinds of characters', () => {
    const words = new SavedChinese([term(['学生'], 5), term(['頭髮'], 2)])
    expect(words.get('學生')?.status).toBe(5)
    expect(words.has('头发')).toBe(true)
    expect(words.has('老师')).toBe(false)
  })

  it('keep their own level when both ways were saved', () => {
    const words = new SavedChinese([term(['学生'], 5), term(['學生'], 1)])
    expect(words.get('学生')?.status).toBe(5)
    expect(words.get('學生')?.status).toBe(1)
  })

  it('are changed and not saved twice, also as a phrase', () => {
    const terms = [term(['学生']), term(['中文', '老师'], 3)]
    const saved = { words: new SavedChinese(terms), phrases: new SavedRuns(terms, fold) }
    expect(savedParts(['學生'], saved)).toEqual(['学生'])
    expect(savedParts(['中文', '老師'], saved)).toEqual(['中文', '老师'])
    expect(savedParts(['老師'], saved)).toEqual(['老師'])
    const [match] = findPhrases(tokenize('他是中文老師。', 'zh'), saved.phrases)
    expect(match?.phrase.status).toBe(3)
  })

  it('can be typed either way in a review', () => {
    expect(check('學生', term(['学生']))).toBe('right')
    expect(check('老師', term(['学生']))).toBe('wrong')
  })
})

describe('how words are shown', () => {
  const tokens = tokenize('头发，很长', 'zh')

  it('has a reading above each character, in the characters asked for', () => {
    const shown = dress(tokens, 'zh', { readings: 'zhuyin', characters: 'traditional' })
    expect(shown[0]).toEqual({
      text: '頭髮',
      norm: '头发',
      ruby: [
        ['頭', 'ㄊㄡˊ'],
        ['髮', 'ㄈㄚˇ'],
      ],
    })
    expect(shown.map((t) => t.text).join('')).toBe('頭髮，很長')
  })

  it('is as written when nothing was chosen, and in other languages', () => {
    expect(dress(tokens, 'zh', { readings: 'none', characters: 'original' })).toBe(tokens)
    expect(dress(tokens, 'ja', { readings: 'furigana', characters: 'original' })).toBe(tokens)
    expect(hanzi()).not.toBeNull()
  })
})
