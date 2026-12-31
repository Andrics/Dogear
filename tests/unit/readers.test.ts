// @vitest-environment node
import { gzipSync, strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { blockFor, unpackBlock } from '../../src/lib/dictfile'
import { linesOfMarkup, linesOfText, meaningsOf } from '../../src/lib/markup'
import { lookUpOffline } from '../../src/lib/offline'
import { Packer } from '../../src/lib/packer'
import { type OwnDictionary, readDictionaries } from '../../src/lib/readers'
import { KLEINES_BZ2, KLEINES_XZ } from '../fixtures/kleines'

const file = (name: string, data: string | Uint8Array) => new File([data as BlobPart], name)

async function readAll(files: File[], lang: string, onProgress = (_: number) => {}) {
  const found: OwnDictionary[] = []
  for await (const one of readDictionaries(files, lang, onProgress)) found.push(one)
  return found
}
const readOne = async (files: File | File[], lang: string) =>
  (await readAll([files].flat(), lang))[0] as OwnDictionary

/** Looks a word up the way the app does. */
const look = ({ blocks, firstKeys, lang, unclassed }: OwnDictionary, text: string, after = '') =>
  lookUpOffline(
    text,
    after,
    lang,
    async (key) => {
      const block = blocks[blockFor(key, firstKeys)]
      return block && unpackBlock(block).get(key)
    },
    unclassed,
  )

/** Only the meanings, which is what most of these tests are about. */
const means = async (dictionary: OwnDictionary, text: string) =>
  (await look(dictionary, text)).flatMap((e) => e.senses.flatMap((s) => s.definitions))

const yomitan = (terms: unknown[], index: object = {}, others: Record<string, unknown> = {}) => {
  const files: Record<string, unknown> = {
    'index.json': { title: 'Test', format: 3, revision: '1', ...index },
    'term_bank_1.json': terms,
    ...others,
  }
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([n, c]) => [n, strToU8(JSON.stringify(c))])),
  )
}

const TAGS = {
  'tag_bank_1.json': [
    ['v1', 'partOfSpeech', 0, 'Ichidan verb', 0],
    ['n', 'partOfSpeech', 0, 'noun (common) (futsuumeishi)', 0],
    ['1', '', 0, 'first meaning', 0],
  ],
}

describe('Yomitan dictionaries', () => {
  const terms = [
    ['食べる', 'たべる', '2 v1', 'v1', 5, ['to live on'], 1, ''],
    ['食べる', 'たべる', '1 v1', 'v1', 9, ['to eat'], 1, ''],
    ['喰べる', 'たべる', '1 v1', 'v1', 1, ['to devour'], 1, ''],
    ['人', 'ひと', 'n', '', 3, ['person', { type: 'text', text: 'someone' }], 2, ''],
    ['人', 'にん', 'n', '', 2, ['counter for people'], 3, ''],
    ['ヒト', '', 'forms', '', 0, ['人', 'ヒト'], 2, ''],
    ['絵', 'え', '', '', 0, [{ type: 'image', path: 'e.png' }], 4, ''],
  ]
  const read = () => readOne(file('a.zip', yomitan(terms, {}, TAGS)), 'ja')

  it('puts the meanings of a word together, the best known first', async () => {
    const dictionary = await read()
    expect(dictionary).toMatchObject({ name: 'Test', lang: 'ja', words: 4, unclassed: false })
    expect(await look(dictionary, '食べる')).toEqual([
      {
        word: '食べる',
        reading: 'たべる',
        senses: [{ partOfSpeech: 'Ichidan verb', definitions: ['to eat', 'to live on'] }],
      },
    ])
  })

  it('finds bent words, words by their reading, and rare spellings', async () => {
    const dictionary = await read()
    expect(await means(dictionary, '食べました')).toEqual(['to eat', 'to live on'])
    expect(await means(dictionary, 'たべる')).toEqual(['to eat', 'to live on', 'to devour'])
    // Not the other reading of the same character.
    expect(await means(dictionary, 'ひと')).toEqual(['person', 'someone'])
    expect(await means(dictionary, 'ヒト')).toContain('person')
    expect(await look(dictionary, '絵')).toEqual([])
  })

  it('goes by the language in the file, when it says so', async () => {
    const data = yomitan([['Haus', '', '', '', 0, ['house'], 0, '']], { sourceLanguage: 'de' })
    expect((await readOne(file('a.zip', data), 'es')).lang).toBe('de')
    const other = yomitan([['x', '', '', '', 0, ['y'], 0, '']], { sourceLanguage: 'eo' })
    expect((await readOne(file('a.zip', other), 'es')).lang).toBe('es')
  })

  it('follows the forms of a word to where it is explained', async () => {
    const data = yomitan(
      [
        ['hablar', '', '', 'v', 0, ['to speak'], 0, ''],
        ['hablo', '', '', '', 0, [['hablar', ['first person']]], 0, ''],
      ],
      { sourceLanguage: 'es' },
    )
    const dictionary = await readOne(file('a.zip', data), 'es')
    expect(await means(dictionary, 'Hablo')).toEqual(['to speak'])
    expect(dictionary.words).toBe(1)
  })

  it('reads the first version of the format', async () => {
    const data = yomitan([['犬', 'いぬ', 'n', '', 0, 'dog', 'spy']], { format: 1 })
    expect(await means(await readOne(file('a.zip', data), 'ja'), '犬')).toEqual(['dog', 'spy'])
  })

  it('says when there are no meanings in it', async () => {
    const data = zipSync({
      'index.json': strToU8('{"title":"Frequencies","format":3,"revision":"1"}'),
      'term_meta_bank_1.json': strToU8('[["人","freq",1]]'),
    })
    await expect(readAll([file('f.zip', data)], 'ja')).rejects.toThrow(
      '"Frequencies" has no meanings of words in it',
    )
  })

  it('refuses damaged files', async () => {
    const data = yomitan(terms)
    await expect(readAll([file('a.zip', data.slice(0, -30))], 'ja')).rejects.toThrow('damaged')
    const broken = zipSync({
      'index.json': strToU8('{"title":"T","format":3}'),
      'term_bank_1.json': strToU8('[["a"'),
    })
    await expect(readAll([file('a.zip', broken)], 'ja')).rejects.toThrow('damaged')
  })
})

describe('laid-out definitions', () => {
  const tag = (name: string, title: string) => ({
    tag: 'span',
    title,
    data: { class: 'tag', content: name },
    content: title.slice(0, 1),
  })

  it('keeps the meanings and what kind of word it is, and leaves the rest out', () => {
    const glossary = (...words: string[]) => ({
      tag: 'ul',
      data: { content: 'glossary' },
      content: words.map((content) => ({ tag: 'li', content })),
    })
    const content = [
      {
        tag: 'li',
        content: [
          tag('part-of-speech-info', 'noun (common) (futsuumeishi)'),
          tag('part-of-speech-info', 'suru verb'),
          { tag: 'li', content: [tag('misc-info', 'slang'), glossary('show', 'display')] },
          {
            tag: 'li',
            content: [
              glossary('match'),
              { tag: 'div', data: { content: 'extra-info' }, content: 'See also' },
            ],
          },
        ],
      },
      { tag: 'li', content: [tag('part-of-speech-info', 'prefix'), glossary('one')] },
      { tag: 'div', data: { content: 'attribution' }, content: 'JMdict' },
    ]
    expect(meaningsOf(content)).toEqual([
      { partOfSpeech: 'noun, suru verb', lines: ['show; display', 'match'] },
      { partOfSpeech: 'prefix', lines: ['one'] },
    ])
  })

  it('shows everything rather than nothing, without readings and pictures', () => {
    const ruby = { tag: 'ruby', content: ['漢', { tag: 'rt', content: 'かん' }] }
    const content = { tag: 'div', data: { content: 'extra-info' }, content: [ruby, '字'] }
    expect(meaningsOf(content)).toEqual([{ partOfSpeech: '', lines: ['漢字'] }])
    expect(meaningsOf({ tag: 'img', path: 'a.png' })).toEqual([])
  })
})

describe('markup', () => {
  it('becomes plain lines', () => {
    expect(
      linesOfMarkup(
        '<style>b{}</style><k>casa</k><div class="x">house<br/>home &amp; <b>hearth</b></div>' +
          '<script>alert(1)</script><p>&#8220;caf&#xe9;&#8221;</p>',
      ),
    ).toEqual(['house', 'home & hearth', '“café”'])
  })

  it('never turns text into markup again', () => {
    expect(linesOfMarkup('&lt;img src=x&gt;')).toEqual(['<img src=x>'])
  })

  it('joins lines that were only broken to fit a page', () => {
    const long = '     n 1: a member of the genus Canis (probably descended from the'
    expect(linesOfText(`${long}\n          common wolf)\n     2: a sausage`)).toEqual([
      'n 1: a member of the genus Canis (probably descended from the common wolf)',
      '2: a sausage',
    ])
  })
})

/** Makes a StarDict dictionary. Each word has the bytes of its article. */
function stardict(words: [string, Uint8Array][], info: Record<string, string> = {}, wide = false) {
  const index: number[] = []
  const articles: number[] = []
  const number = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]
  for (const [word, article] of words) {
    index.push(...strToU8(word), 0, ...(wide ? number(0) : []), ...number(articles.length))
    index.push(...number(article.length))
    articles.push(...article)
  }
  const about = { bookname: 'Star', ...(wide && { idxoffsetbits: '64' }), ...info }
  const lines = Object.entries(about).map(([key, value]) => `${key}=${value}`)
  return {
    ifo: file('s.ifo', `StarDict's dict ifo file\r\nversion=3.0.0\r\n${lines.join('\r\n')}`),
    idx: file('s.idx', new Uint8Array(index)),
    dict: file('s.dict.dz', gzipSync(new Uint8Array(articles))),
  }
}

describe('StarDict dictionaries', () => {
  const base64 = (text: string) => Uint8Array.from(Buffer.from(text, 'base64'))

  it.each([
    ['tar.xz', KLEINES_XZ],
    ['tar.bz2', KLEINES_BZ2],
  ])('opens a %s archive', async (ending, data) => {
    const dictionary = await readOne(file(`kleines.${ending}`, base64(data)), 'de')
    expect(dictionary).toMatchObject({ name: 'Kleines Wörterbuch', lang: 'de', words: 3 })
    expect(await means(dictionary, 'haus')).toEqual(['house', 'building'])
    // From the list of synonyms.
    expect(await means(dictionary, 'lief')).toEqual(['to run'])
  })

  it('reads its files when they are chosen together, with compressed articles', async () => {
    const { ifo, idx, dict } = stardict(
      [
        ['casa', strToU8('casa\ncasa {home}')],
        ['perro', strToU8('dog')],
      ],
      { sametypesequence: 'm' },
    )
    const dictionary = await readOne([dict, idx, ifo], 'es')
    expect(await means(dictionary, 'Casa')).toEqual(['casa home'])
    expect(await means(dictionary, 'perro')).toEqual(['dog'])
  })

  it('takes articles with several kinds of content apart', async () => {
    const mixed = strToU8('tkasa\0h<b>house</b><br>home\0')
    const sound = new Uint8Array([...strToU8('W'), 0, 0, 0, 2, 9, 9, ...strToU8('mhome\0')])
    const { ifo, idx, dict } = stardict(
      [
        ['casa', mixed],
        ['hogar', sound],
      ],
      {},
      true,
    )
    const dictionary = await readOne([ifo, idx, dict], 'es')
    expect(await look(dictionary, 'casa')).toEqual([
      {
        word: 'casa',
        reading: 'kasa',
        senses: [{ partOfSpeech: '', definitions: ['house', 'home'] }],
      },
    ])
    expect(await means(dictionary, 'hogar')).toEqual(['home'])
  })

  it('leaves out the end of the last field when the kinds are known beforehand', async () => {
    const { ifo, idx, dict } = stardict([['猫', strToU8('ねこ\0cat')]], { sametypesequence: 'ym' })
    const dictionary = await readOne([ifo, idx, dict], 'ja')
    expect(await look(dictionary, 'ねこ')).toMatchObject([{ word: '猫', reading: 'ねこ' }])
  })

  it('finds bent Japanese words though it never says how they bend', async () => {
    const { ifo, idx, dict } = stardict([['食べる', strToU8('eat')]], { sametypesequence: 'm' })
    const dictionary = await readOne([ifo, idx, dict], 'ja')
    expect(dictionary.unclassed).toBe(true)
    expect(await means(dictionary, '食べました')).toEqual(['eat'])
  })

  it('asks for the files that are missing', async () => {
    const { ifo, idx, dict } = stardict([['a', strToU8('b')]], { sametypesequence: 'm' })
    await expect(readAll([ifo, idx], 'es')).rejects.toThrow('"Star" is not complete')
    await expect(readAll([dict], 'es')).rejects.toThrow('has several files')
  })

  it('refuses an index that points outside the articles', async () => {
    const { ifo, idx } = stardict([['a', strToU8('longer')]], { sametypesequence: 'm' })
    const { dict } = stardict([['a', strToU8('b')]])
    await expect(readAll([ifo, idx, dict], 'es')).rejects.toThrow('damaged')
  })
})

describe('lists of words', () => {
  it('reads a word, a tab and its meanings', async () => {
    const list =
      '\uFEFF#separator:tab\nCasa\thouse\\nhome\tbuilding\r\nperro\t"<b>dog</b>"\n\nnada\n'
    const dictionary = await readOne(file('Mis palabras.txt', list), 'es')
    expect(dictionary).toMatchObject({ name: 'Mis palabras', words: 2 })
    expect(await means(dictionary, 'casa')).toEqual(['house', 'home', 'building'])
    expect(await means(dictionary, 'perro')).toEqual(['dog'])
  })

  it('refuses other text', async () => {
    await expect(readAll([file('story.txt', 'Once\nupon\na time')], 'es')).rejects.toThrow(
      '"story.txt" is not a list of words',
    )
  })
})

describe('choosing files', () => {
  it('reads several dictionaries at once, and says how far it is', async () => {
    const { ifo, idx, dict } = stardict([['a', strToU8('b')]], { sametypesequence: 'm' })
    const zip = yomitan([['犬', '', '', '', 0, ['dog'], 0, '']])
    const done: number[] = []
    const found = await readAll([file('y.zip', zip), ifo, idx, dict], 'ja', (n) => done.push(n))
    expect(found.map((d) => d.name)).toEqual(['Test', 'Star'])
    expect(done).toEqual([...done].sort((a, b) => a - b))
    expect(done.at(-1)).toBe(1)
  })

  it.each([
    ['book.mdx', strToU8('something else'), 'is no dictionary that Dogear can read'],
    ['a.7z', new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0, 0]), "can't open 7z and rar"],
    ['a.zip', zipSync({ 'photo.png': new Uint8Array(3) }), 'There is no dictionary in "a.zip"'],
  ])('explains what is wrong with %s', async (name, data, message) => {
    await expect(readAll([file(name, data)], 'es')).rejects.toThrow(message)
  })
})

describe('packing', () => {
  it('merges what had to be put away in parts, in the right order', () => {
    const packer = new Packer()
    // Long enough for several parts, with every word in more than one of them.
    const filler = 'x'.repeat(4000)
    for (let round = 0; round < 3; round++) {
      for (let n = 2999; n >= 0; n--) {
        packer.add(
          `k${String(n).padStart(4, '0')}`,
          { w: `w${n}`, s: [['', `${round} ${filler}`]] },
          round,
        )
      }
    }
    const packed = packer.finish()
    expect(packed.words).toBe(3000)
    expect([...packed.firstKeys].sort()).toEqual(packed.firstKeys)
    const block = packed.blocks[blockFor('k1234', packed.firstKeys)] as Uint8Array
    const [word] = unpackBlock<{ w: string; s: string[][] }>(block).get('k1234') ?? []
    expect(word?.w).toBe('w1234')
    expect(word?.s[0]?.slice(1).map((line) => line[0])).toEqual(['2', '1', '0'])
  })
})
