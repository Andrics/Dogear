import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../../src/db'
import { createBackup } from '../../src/lib/backup'
import {
  type Cut,
  correctionFor,
  cutId,
  cutsMark,
  mergeCuts,
  readCuts,
  setCuts,
  stretchOf,
} from '../../src/lib/cuts'
import { foldHanzi } from '../../src/lib/hanzi'
import { SavedChinese, SavedJapanese, SavedRuns, savedParts, savedWords } from '../../src/lib/saved'
import { newTerm, type Status } from '../../src/lib/terms'
import {
  findPhrases,
  forgetPrepared,
  parseText,
  remember,
  type Token,
  tokenize,
  tokensOf,
  wordsOf,
} from '../../src/lib/text'
import { syncCuts } from '../../src/sync/cuts'
import { syncOnce } from '../../src/sync/engine'
import { MemoryRemote } from './memoryremote'

let clock = 0
const cut = (lang: string, parts: string[], change: Partial<Cut> = {}): Cut => {
  const letters = parts.join('')
  return {
    id: cutId(lang, letters, change.sentence),
    lang,
    letters,
    parts,
    at: ++clock,
    ...change,
  }
}
const split = (text: string, words: (string | Omit<Token, 'norm'>)[]) =>
  remember([
    [
      text,
      tokensOf(
        words.map((w) => (typeof w === 'string' ? { text: w } : w)),
        'ja',
      ),
    ],
  ])
const texts = (text: string, lang = 'ja') => tokenize(text, lang).map((t) => t.text)
const term = (lang: string, parts: string[], text = parts.join(''), status: Status = 1) =>
  newTerm({ lang, text, parts, status })

afterEach(() => {
  forgetPrepared()
  for (const lang of ['ja', 'zh', 'fr', 'en', 'ko']) setCuts(lang, [])
})

describe('corrections', () => {
  it('join and split words wherever their letters are, and only there', () => {
    split('東京都は花。', ['東京', '都', 'は', '花', '。'])
    split('はなしたのは東京。', ['はなした', 'の', 'は', '東京', '。'])
    setCuts('ja', [cut('ja', ['東京都']), cut('ja', ['はな', 'した'])])
    expect(texts('東京都は花。')).toEqual(['東京都', 'は', '花', '。'])
    expect(texts('はなしたのは東京。')).toEqual(['はな', 'した', 'の', 'は', '東京', '。'])
    expect(wordsOf('東京都は花。', 'ja')).toEqual(['東京都', 'は', '花'])
    expect(parseText('東京都は花。', 'ja')[0]?.sentences[0]?.words).toBe(3)
  })

  it('never cut through a word that begins or ends elsewhere', () => {
    split('東京都庁', ['東京', '都庁'])
    setCuts('ja', [cut('ja', ['東京都'])])
    expect(texts('東京都庁')).toEqual(['東京', '都庁'])
  })

  it('hold with every way of splitting', () => {
    split('食べました。', ['食', 'べ', 'まし', 'た', '。'])
    setCuts('ja', [cut('ja', ['食べ', 'ました'])])
    expect(texts('食べました。')).toEqual(['食べ', 'ました', '。'])
    split('食べました。', ['食べました', '。'])
    expect(texts('食べました。')).toEqual(['食べ', 'ました', '。'])
  })

  it('work on what earlier ones made, in the order of time', () => {
    split('ABCD', ['AB', 'CD'])
    const first = cut('ja', ['a', 'b'])
    const second = cut('ja', ['bcd'])
    setCuts('ja', [second, first])
    expect(texts('ABCD')).toEqual(['A', 'BCD'])
    // Without the first, the second has nothing to hold on to.
    setCuts('ja', [second, { ...first, parts: null, at: ++clock }])
    expect(texts('ABCD')).toEqual(['AB', 'CD'])
  })

  it('can hold in one sentence only', () => {
    split('花はな。', ['花', 'は', 'な', '。'])
    split('はな ', ['は', 'な', ' '])
    setCuts('ja', [cut('ja', ['はな'], { sentence: 'はな' })])
    expect(texts('はな ')).toEqual(['はな', ' '])
    expect(texts('花はな。')).toEqual(['花', 'は', 'な', '。'])
  })

  it('work in languages with spaces, and keep capitals as they are', () => {
    setCuts('fr', [cut('fr', ['porte-monnaie']), cut('fr', ["aujourd'", 'hui'])])
    expect(texts('Porte-monnaie, aujourd’hui.', 'fr')).toEqual([
      'Porte-monnaie',
      ', ',
      'aujourd’',
      'hui',
      '.',
    ])
    expect(wordsOf('Porte-monnaie', 'fr')).toEqual(['porte-monnaie'])
    setCuts('ko', [cut('ko', ['학교', '에'])])
    expect(texts('학교에 가요', 'ko')).toEqual(['학교', '에', ' ', '가요'])
  })

  it('bring readings along where those are certain', () => {
    split('食べには東京都', [
      { text: '食べ', ruby: [['食', 'た'], ['べ']], romaji: 'tabe' },
      { text: 'には', romaji: 'niwa' },
      { text: '東京', ruby: [['東京', 'とうきょう']], romaji: 'tōkyō' },
      { text: '都', ruby: [['都', 'と']], romaji: 'to' },
    ])
    setCuts('ja', [cut('ja', ['に', 'は']), cut('ja', ['東京都'])])
    const [, ni, ha, city] = tokenize('食べには東京都', 'ja')
    expect(ni).toMatchObject({ text: 'に', romaji: 'ni' })
    expect(ha).toMatchObject({ text: 'は', romaji: 'wa' })
    expect(city).toMatchObject({
      romaji: 'tōkyōto',
      ruby: [
        ['東京', 'とうきょう'],
        ['都', 'と'],
      ],
    })
    // Which part of とうきょう is 東 can't be told.
    setCuts('ja', [cut('ja', ['東', '京']), cut('ja', ['食', 'べ'])])
    const now = tokenize('食べには東京都', 'ja')
    expect(now.find((t) => t.text === '東')).toEqual({
      text: '東',
      norm: '東',
      cut: 'ja|東京',
    })
    expect(now[0]).toMatchObject({ text: '食', ruby: [['食', 'た']], romaji: 'ta' })
    expect(now[1]).toMatchObject({ text: 'べ', romaji: 'be' })
  })

  it('tell texts apart by the ones that matter to them', () => {
    expect(cutsMark('東京都', 'ja')).toBe('')
    const city = cut('ja', ['東京都'])
    setCuts('ja', [city])
    const mark = cutsMark('ここは東京都です', 'ja')
    expect(mark).not.toBe('')
    expect(cutsMark('ここは大阪です', 'ja')).toBe('')
    setCuts('ja', [city, cut('ja', ['大', '阪'])])
    expect(cutsMark('ここは東京都です', 'ja')).toBe(mark)
    setCuts('ja', [cut('ja', ['東京', '都'])])
    expect(cutsMark('ここは東京都です', 'ja')).not.toBe(mark)
  })

  it('keep the same list while nothing changes', () => {
    const list = setCuts('ja', [cut('ja', ['東京都'])])
    expect(setCuts('ja', structuredClone(list))).toBe(list)
  })
})

describe('making a correction', () => {
  const tokens = tokensOf(
    ['今日', 'は', '東京', '都', 'に', '。', '行く'].map((text) => ({ text })),
    'ja',
  )

  it('offers the words around, up to punctuation', () => {
    expect(stretchOf(tokens, 3, 3)).toMatchObject({
      from: 1,
      characters: ['は', '東', '京', '都', 'に'],
      cuts: [false, true, false, true, true],
    })
    expect(stretchOf(tokens, 6, 6)?.characters).toEqual(['行', 'く'])
  })

  it('has nothing to offer for a lone letter or words with a space between', () => {
    const words = tokenize('Yo soy a casa', 'es')
    expect(stretchOf(words, 4, 4)).toBeNull()
    expect(stretchOf(words, 0, 2)).toBeNull()
    expect(stretchOf(words, 0, 0)?.characters).toEqual(['Y', 'o'])
  })

  it('covers the whole words that change and no others', () => {
    const stretch = stretchOf(tokens, 2, 2)
    if (!stretch) throw new Error('Nothing to correct')
    expect(stretch.characters.join('')).toBe('今日は東京都に')
    const change = (...places: number[]) =>
      correctionFor(
        stretch,
        stretch.cuts.map((c, i) => (places.includes(i) ? !c : c)),
        'ja',
      )
    expect(change()).toBeNull()
    expect(change(5)).toMatchObject({ letters: '東京都', parts: ['東京都'] })
    expect(change(4)).toMatchObject({ letters: '東京', parts: ['東', '京'] })
    expect(change(4, 5)).toMatchObject({ letters: '東京都', parts: ['東', '京都'] })
    expect(change(5)?.replaced.map((t) => t.text)).toEqual(['東京', '都'])
    expect(change(1)).toMatchObject({ letters: '今日', parts: ['今', '日'] })
    expect(change(6)).toMatchObject({ letters: '都に', parts: ['都に'] })
  })
})

describe('saved words after a correction', () => {
  it('keep their color in Japanese and Chinese, joined or split', () => {
    split('はなした', ['はなした'])
    const saved = term('ja', ['はなした'])
    setCuts('ja', [cut('ja', ['はな', 'した'])])
    const [match] = new SavedRuns([saved]).find(tokenize('はなした', 'ja'))
    expect(match).toMatchObject({ start: 0, end: 2, phrase: saved })

    const phrase = term('zh', ['北京', '大学'])
    setCuts('zh', [cut('zh', ['北京大学'])])
    expect(new SavedChinese([phrase]).get('北京大学')).toBe(phrase)
    expect(new SavedRuns([phrase], foldHanzi).get('北京大学')).toBe(phrase)
  })

  it("don't make a joined word known because its pieces are", () => {
    const pieces = [term('ja', ['東京'], '東京', 5), term('ja', ['都'], '都', 5)]
    setCuts('ja', [cut('ja', ['東京都'])])
    expect(new SavedJapanese(pieces).get('東京都')).toBeUndefined()
  })

  it('keep their color in languages with spaces, and stay one word', () => {
    const today = term('fr', ["aujourd'hui"])
    const purse = term('fr', ['porte', 'monnaie'], 'porte-monnaie')
    const other = term('fr', ['porte', 'ouverte'], 'porte ouverte')
    setCuts('fr', [cut('fr', ["aujourd'", 'hui']), cut('fr', ['porte-monnaie'])])
    const saved = savedWords([today, purse, other], 'fr')
    const find = (text: string) => findPhrases(tokenize(text, 'fr'), saved.phrases)[0]?.phrase
    expect(find("C'est aujourd'hui.")).toBe(today)
    expect(find('Une porte ouverte.')).toBe(other)
    expect(saved.words.get('porte-monnaie')).toBe(purse)
    expect(savedParts(["aujourd'", 'hui'], saved)).toEqual(["aujourd'hui"])
    expect(savedParts(['porte-monnaie'], saved)).toEqual(['porte', 'monnaie'])
    expect(savedParts(['autre'], saved)).toEqual(['autre'])
  })
})

describe('syncCuts', () => {
  let remote: MemoryRemote
  let pc: AppDatabase
  let phone: AppDatabase
  let n = 0
  beforeEach(() => {
    remote = new MemoryRemote()
    pc = new AppDatabase(`cuts-${n++}`)
    phone = new AppDatabase(`cuts-${n++}`)
  })
  afterEach(async () => {
    await pc.delete()
    await phone.delete()
  })
  const expectSame = async () => expect(await phone.cuts.toArray()).toEqual(await pc.cuts.toArray())

  it('brings corrections over, then writes nothing more', async () => {
    await pc.cuts.add(cut('ja', ['東京都']))
    await syncCuts(pc, remote)
    expect((await syncCuts(phone, remote)).received).toBe(true)
    await expectSame()
    const { writes } = remote
    expect((await syncCuts(pc, remote)).received).toBe(false)
    expect((await syncCuts(phone, remote)).received).toBe(false)
    expect(remote.writes).toBe(writes)
  })

  it('ends the same everywhere, also after a tie or writing at the same moment', async () => {
    const old = cut('ja', ['東京', '都'])
    await pc.cuts.bulkAdd([old, cut('ja', ['はな'], { at: 50 })])
    await phone.cuts.bulkAdd([
      { ...old, parts: ['東京都'], at: old.at + 1 },
      cut('ja', ['は', 'な'], { at: 50 }),
    ])
    remote.interrupt = () => syncCuts(phone, remote)
    await syncCuts(pc, remote)
    await syncCuts(phone, remote)
    await expectSame()
    expect((await pc.cuts.get('ja|東京都'))?.parts).toEqual(['東京都'])
  })

  it('keeps away what was taken back', async () => {
    const wrong = cut('ja', ['はな'])
    await pc.cuts.add(wrong)
    await syncCuts(pc, remote)
    await syncCuts(phone, remote)
    await phone.cuts.put({ ...wrong, parts: null, at: wrong.at + 1 })
    await syncCuts(phone, remote)
    await syncCuts(pc, remote)
    expect((await pc.cuts.get(wrong.id))?.parts).toBeNull()
  })

  it('survives a device with an older version, which sees nothing of it', async () => {
    await pc.cuts.add(cut('ja', ['東京都']))
    await pc.terms.add(term('ja', ['東京都']))
    await syncOnce(pc, remote)
    await syncCuts(pc, remote)
    const state = JSON.parse(
      strFromU8(gunzipSync(remote.files.get('/state.json.gz')?.data as Uint8Array)),
    )
    expect(Object.keys(state)).not.toContain('corrections')
    expect(state.terms).toHaveLength(1)
    // The older version syncs lessons and words with the same code, and nothing else.
    await phone.terms.add(term('ja', ['花']))
    await syncOnce(phone, remote)
    await syncOnce(pc, remote)
    const { writes } = remote
    await syncCuts(pc, remote)
    expect(remote.writes).toBe(writes)
    expect(await pc.cuts.count()).toBe(1)
    expect(await pc.terms.count()).toBe(2)
  })

  it('changes nothing here when the file is damaged or from a newer version', async () => {
    const mine = cut('ja', ['東京都'])
    await pc.cuts.add(mine)
    const put = (value: unknown) =>
      remote.put('/corrections.json.gz', gzipSync(strToU8(JSON.stringify(value))))
    await put({ version: 1, corrections: [{ ...mine, parts: ['東京'] }] })
    await expect(syncCuts(pc, remote)).rejects.toThrow('damaged')
    await put({ version: 2, corrections: [] })
    await expect(syncCuts(pc, remote)).rejects.toThrow('newer version')
    expect(await pc.cuts.toArray()).toEqual([mine])
  })

  it('come with a backup, and older backups still open', async () => {
    const mine = cut('ja', ['東京都'])
    const backup = await createBackup(pc)
    expect(readCuts(JSON.stringify(backup))).toEqual([])
    const saved = readCuts(JSON.stringify({ ...backup, corrections: [mine] }))
    expect(await mergeCuts(pc, saved)).toBe(1)
    expect(await mergeCuts(pc, saved)).toBe(0)
    expect(() => readCuts(JSON.stringify({ corrections: [{ id: 'x' }] }))).toThrow('damaged')
  })
})
