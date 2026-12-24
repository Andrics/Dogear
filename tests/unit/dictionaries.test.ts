import { describe, expect, it } from 'vitest'
import { Collection } from '../../dictionaries/collection'
import {
  type JMdict,
  pinyin,
  readCedict,
  readJMdict,
  readWiktionary,
  readWiktionaryLine,
} from '../../dictionaries/sources'
import { blockFor, openDictionary, unpackBlock } from '../../src/lib/dictfile'
import { lookUpOffline } from '../../src/lib/offline'

/** Packs a dictionary and looks things up in it, the way the app does. */
function reader(collection: Collection) {
  const { header, blocks } = openDictionary(collection.pack())
  const first = header.blocks.map(([key]) => key)
  return (text: string, after = '') =>
    lookUpOffline(text, after, collection.lang, async (key) => {
      const block = blocks[blockFor(key, first)]
      return block && unpackBlock(block).get(key)
    })
}

const spelling = (text: string, common = true, tags: string[] = []) => ({
  text,
  common,
  tags,
  appliesToKanji: ['*'],
})
const sense = (partOfSpeech: string[], gloss: string[], misc: string[] = []) => ({
  partOfSpeech,
  misc,
  gloss: gloss.map((text) => ({ text })),
})

describe('Japanese', () => {
  const source: JMdict = {
    tags: { unc: 'unclassified' },
    words: [
      { kanji: [], kana: [spelling('たべ', false)], sense: [sense(['unc'], ['rare thing'])] },
      {
        kanji: [spelling('食べる'), spelling('喰べる', false, ['sK'])],
        kana: [spelling('たべる')],
        sense: [
          sense(['v1', 'vt'], ['to eat']),
          sense(['v1', 'vt'], ['to live on', 'to live off']),
        ],
      },
      { kanji: [spelling('食')], kana: [spelling('しょく')], sense: [sense(['n'], ['food'])] },
      {
        kanji: [spelling('勉強')],
        kana: [spelling('べんきょう')],
        sense: [sense(['n', 'vs', 'vt'], ['study'])],
      },
      {
        kanji: [spelling('此れ', false)],
        kana: [spelling('これ')],
        sense: [sense(['pn'], ['this'], ['uk'])],
      },
      { kanji: [spelling('高')], kana: [spelling('たか')], sense: [sense(['n'], ['amount'])] },
      {
        kanji: [spelling('高い')],
        kana: [spelling('たかい')],
        sense: [sense(['adj-i'], ['high'])],
      },
    ],
  }
  const collection = new Collection('ja')
  readJMdict(source, collection)
  const look = reader(collection)

  it('shows the reading and the kind of word', async () => {
    expect(await look('食べる')).toEqual([
      {
        word: '食べる',
        reading: 'たべる',
        senses: [
          { partOfSpeech: 'ichidan verb', definitions: ['to eat', 'to live on; to live off'] },
        ],
      },
    ])
  })

  it('finds a word by its kana and by other spellings', async () => {
    expect((await look('たべる'))[0]?.word).toBe('食べる')
    expect((await look('喰べる'))[0]?.word).toBe('食べる')
    expect(await look('此れ')).toMatchObject([{ word: 'これ', reading: '此れ' }])
  })

  it('puts a word together that the reader split, with the tapped part below it', async () => {
    const found = await look('食', 'べました。そして')
    expect(found.map((e) => e.word)).toEqual(['食べる', '食'])
  })

  it('does not read past punctuation', async () => {
    expect((await look('食', '、べる')).map((e) => e.word)).toEqual(['食'])
  })

  it('takes only endings that suit the word', async () => {
    expect((await look('勉強', 'しています')).map((e) => e.word)).toEqual(['勉強'])
    expect((await look('高', 'くない')).map((e) => e.word)).toEqual(['高い', '高'])
    // 食 is a noun, so 食い can't be one of its forms.
    expect((await look('食', 'い')).map((e) => e.word)).toEqual(['食'])
  })

  it('finds each word in a phrase', async () => {
    expect((await look('これ食べた')).map((e) => e.word)).toEqual(['これ', '食べる'])
    expect(await look('ぬぬぬ')).toEqual([])
  })
})

describe('Chinese', () => {
  const collection = new Collection('zh')
  readCedict(
    [
      '# CC-CEDICT',
      '王 王 [Wang2] /surname Wang/',
      '王 王 [wang2] /king or monarch/CL:個|个[ge4]/',
      '圖書館 图书馆 [tu2 shu1 guan3] /library/',
      '圖書 图书 [tu2 shu1] /books/',
      '三 三 [san1] /three/',
      '本 本 [ben3] /root/',
      'broken line',
    ].join('\r\n'),
    collection,
  )
  const look = reader(collection)

  it('writes pinyin with its tone marks', () => {
    expect(pinyin('ni3 hao3')).toBe('nǐ hǎo')
    expect(pinyin('lu:4 se4')).toBe('lǜ sè')
    expect(pinyin('gui4 zou3 liu2 xiong2 Ou1')).toBe('guì zǒu liú xióng Ōu')
    expect(pinyin('ma5')).toBe('ma')
  })

  it('finds simplified and traditional writing', async () => {
    const library = { word: '图书馆 / 圖書館', reading: 'tú shū guǎn' }
    expect(await look('图书馆')).toMatchObject([library])
    expect(await look('圖書館')).toMatchObject([library])
  })

  it('puts names after ordinary words', async () => {
    expect((await look('王')).map((e) => e.senses[0]?.definitions)).toEqual([
      ['king or monarch', 'CL:個|个 (gè)'],
      ['surname Wang'],
    ])
  })

  it('joins and splits words where the reader cut them differently', async () => {
    expect((await look('图书', '馆学习')).map((e) => e.word)).toEqual([
      '图书馆 / 圖書館',
      '图书 / 圖書',
    ])
    expect((await look('三本', '书')).map((e) => e.word)).toEqual(['三', '本'])
  })
})

describe('Wiktionary', () => {
  const lines = [
    {
      word: 'comer',
      lang_code: 'es',
      pos: 'verb',
      senses: [
        { glosses: ['to eat'] },
        { glosses: ['to use up', 'to eat up'] },
        { tags: ['no-gloss'] },
      ],
      forms: [
        { form: 'comían', tags: ['imperfect'] },
        { form: 'he comido', tags: ['perfect'] },
        { form: 'es-conj', tags: ['inflection-template'] },
      ],
    },
    {
      word: 'como',
      lang_code: 'es',
      pos: 'verb',
      senses: [{ glosses: ['first-person singular of comer'], form_of: [{ word: 'comer' }] }],
    },
    { word: 'como', lang_code: 'es', pos: 'adv', senses: [{ glosses: ['like, as'] }] },
    { word: 'Q', lang_code: 'es', pos: 'character', senses: [{ glosses: ['a letter'] }] },
    { title: 'como', redirect: 'cómo' },
  ].flatMap((line) => readWiktionaryLine(JSON.stringify(line)) ?? [])
  const collection = new Collection('es')
  readWiktionary(
    lines.map((l) => l.entry),
    collection,
  )
  const look = reader(collection)

  it('leaves out letters and redirects', () => {
    expect(lines.map((l) => l.entry[0])).toEqual(['comer', 'como', 'como'])
  })

  it('finds a form through the table of its word', async () => {
    expect(await look('Comían')).toEqual([
      { word: 'comer', senses: [{ partOfSpeech: 'verb', definitions: ['to eat', 'to eat up'] }] },
    ])
    expect(await look('es-conj')).toEqual([])
  })

  it('gives own meanings first, then the word it is a form of, then which form', async () => {
    expect((await look('como')).map((e) => e.senses[0]?.definitions[0])).toEqual([
      'like, as',
      'to eat',
      'first-person singular of comer',
    ])
  })

  it('ignores stress marks in Russian', async () => {
    const russian = new Collection('ru')
    readWiktionary([['собака', 'noun', 'sobaka', ['dog'], [], [], ['соба́ку']]], russian)
    expect(await reader(russian)('собаку')).toMatchObject([{ word: 'собака', reading: 'sobaka' }])
    expect(await reader(russian)('соба́ка')).toHaveLength(1)
  })
})
