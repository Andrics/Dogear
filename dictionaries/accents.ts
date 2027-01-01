// Collects the pitch accents of Japanese words and packs them for the app. Most come from
// UniDic, which only has short words. The dictionary of Open JTalk, a program that speaks, adds
// many compounds, and those that follow a pattern are worked out.
import { createHash } from 'node:crypto'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { accentsOf, beats, LIKELY, type StoredAccent } from '../src/lib/accents.ts'
import {
  blockFor,
  type CatalogEntry,
  openDictionary,
  packDictionary,
  unpackBlock,
} from '../src/lib/dictfile.ts'
import { toHiragana } from '../src/lib/morphemes.ts'
import { Compounds, pairOf, partsOf } from './compounds.ts'
import type { JMdict } from './sources.ts'

/** Words with their reading, as the app asks for them, and the accents they must have. */
const CHECKS: [word: string, reading: string | undefined, accents: string][] = [
  ['橋', 'はし', 'はし 2'],
  ['箸', 'はし', 'はし 1'],
  ['端', 'はし', 'はし 0'],
  ['食べる', 'たべる', 'たべる 2'],
  ['行く', 'いく', 'いく 0'],
  ['高い', 'たかい', 'たかい 2'],
  ['市場', 'いちば、しじょう', 'いちば 1 しじょう 0'],
  ['きれい', '綺麗', 'きれい 1'],
  ['コンピューター', undefined, 'コンピューター 3'],
  ['図書館', 'としょかん', 'としょかん 2'],
  ['日本語', 'にほんご', 'にほんご 0'],
  ['新幹線', 'しんかんせん', 'しんかんせん 3'],
  ['高校生', 'こうこうせい', 'こうこうせい 3'],
  ['印象的', 'いんしょうてき', 'いんしょうてき 0?'],
  ['国民性', 'こくみんせい', 'こくみんせい 0?'],
  ['商店街', 'しょうてんがい', 'しょうてんがい 3?'],
]

/** Accents that Open JTalk has wrong, of words that everyone meets. */
const CORRECTIONS: [word: string, kana: string, accent: number][] = [['高校生', 'こうこうせい', 3]]

/** Columns of UniDic 2.1.2. The word and its kana are in the form a dictionary lists. */
const KIND = 0
const KIND_OF_NOUN = 1
const BENDS = 4
const WORD = 10
const KANA = 18
const ACCENT = 23
const COLUMNS = 26

/** Splits a line of comma-separated values, some of them in quotes. */
const columns = (line: string) =>
  line.includes('"')
    ? [...line.matchAll(/(?:^|,)(?:"([^"]*)"|([^,]*))/g)].map((m) => m[1] ?? m[2] ?? '')
    : line.split(',')

/** What MeCab's dictionary file says about its words: a header of 72 bytes, then four parts. */
function* features(file: Buffer): Generator<string[]> {
  const [words, tokens, length] = [24, 28, 32].map((at) => file.readUInt32LE(at)) as number[]
  const start = 72 + (words as number) + (tokens as number)
  const seen = new Set<string>()
  for (const line of file.toString('utf8', start, start + (length as number)).split('\0')) {
    if (!line || seen.has(line)) continue
    seen.add(line)
    yield columns(line)
  }
}

/** Words that only look the same are left out, and added to `unclear`. */
export function readUnidic(
  rows: Iterable<string[]>,
  unclear = new Set<string>(),
): Map<string, StoredAccent[]> {
  /** Word, then reading, then the accents that ordinary words and names have. */
  const found = new Map<string, Map<string, { word: Set<string>; name: Set<string> }>>()
  for (const row of rows) {
    if (row.length !== COLUMNS) continue
    const accent = row[ACCENT] as string
    if (!/^\d+(,\d+)*$/.test(accent) || row[KIND] === '記号') continue
    // The forms of classical Japanese are listed next to the modern ones.
    if (row[BENDS]?.startsWith('文語')) continue
    const word = row[WORD] as string
    const kana = toHiragana(row[KANA] as string)
    const readings = found.get(word) ?? new Map()
    found.set(word, readings)
    const kinds = readings.get(kana) ?? { word: new Set(), name: new Set() }
    readings.set(kana, kinds)
    kinds[row[KIND_OF_NOUN] === '固有名詞' ? 'name' : 'word'].add(accent)
  }
  const out = new Map<string, StoredAccent[]>()
  for (const [word, readings] of found) {
    const accents: StoredAccent[] = []
    for (const [kana, { word: ordinary, name }] of readings) {
      const said = [...(ordinary.size > 0 ? ordinary : name)]
      const all = [...new Set(said.flatMap((a) => a.split(',').map(Number)))]
      // Different words that only look the same, such as はし. Any answer would be a guess.
      if (said.length > 1 && all.length > 2) {
        unclear.add(pairOf(word, kana))
        continue
      }
      accents.push([kana === toHiragana(word) ? '' : kana, ...all])
    }
    if (accents.length > 0) out.set(word, accents)
  }
  return out
}

/**
 * Reads the dictionary of Open JTalk. Left out are the entries that often turned out wrong when
 * compared with other lists: names, single letters, very short words and a fall at the very end.
 */
export function readOpenJTalk(text: string): Map<string, number> {
  const found = new Map<string, Set<number>>()
  const bad = new Set<string>()
  for (const line of text.split('\n')) {
    const row = line.split(',')
    const [word = '', kana = ''] = [row[0], toHiragana(row[11] ?? '')]
    const [, accent, length] = /^(\d+)\/(\d+)$/.exec(row[13] ?? '') ?? []
    // Bent forms have another word as their base.
    if (!accent || word !== row[10]) continue
    const pair = pairOf(word, kana)
    const count = beats(kana).length
    if (/固有名詞|接尾|フィラー/.test(`${row[4]} ${row[5]} ${row[6]}`)) bad.add(pair)
    if (count !== Number(length) || count < 3 || [...word].length < 2) continue
    if (Number(accent) === count) bad.add(pair)
    found.set(pair, (found.get(pair) ?? new Set()).add(Number(accent)))
  }
  return new Map(
    [...found].flatMap(([pair, accents]) =>
      accents.size === 1 && !bad.has(pair) ? [[pair, [...accents][0] as number]] : [],
    ),
  )
}

/** Every way to write and read the words of the Japanese dictionary. */
export function pairsOf({ words }: Pick<JMdict, 'words'>): Set<string> {
  const pairs = new Set<string>()
  for (const { kanji, kana } of words) {
    for (const { text, appliesToKanji } of kana) {
      if (kanji.length === 0) pairs.add(pairOf(text, toHiragana(text)))
      for (const { text: word } of kanji) {
        if (appliesToKanji?.some((k) => k === '*' || k === word)) {
          pairs.add(pairOf(word, toHiragana(text)))
        }
      }
    }
  }
  return pairs
}

/** Adds the words of `wanted` that UniDic lacks, and says how many of each kind. */
export function addCompounds(
  words: Map<string, StoredAccent[]>,
  spoken: ReadonlyMap<string, number>,
  wanted: ReadonlySet<string>,
  unclear: ReadonlySet<string>,
) {
  const known = new Map<string, number[]>()
  for (const [word, all] of words) {
    for (const [kana, ...accents] of all) known.set(pairOf(word, kana || toHiragana(word)), accents)
  }
  const added = new Map<string, number>()
  for (const [pair, accent] of spoken) {
    if (known.has(pair) || unclear.has(pair)) continue
    known.set(pair, [accent])
    added.set(pair, accent)
  }
  const compounds = new Compounds(known, { has: (pair) => known.has(pair) || wanted.has(pair) })
  const count = { found: 0, likely: 0 }
  const add = (pair: string, accent: number, sign: string) => {
    const [word, kana] = partsOf(pair)
    const all = words.get(sign + word) ?? []
    words.set(sign + word, all)
    all.push([!sign && kana === toHiragana(word) ? '' : kana, accent])
  }
  const corrected = new Map(CORRECTIONS.map(([word, kana, accent]) => [pairOf(word, kana), accent]))
  for (const pair of wanted) {
    if (unclear.has(pair)) continue
    const own = added.get(pair)
    const accent =
      corrected.get(pair) ?? (own !== undefined && compounds.isOdd(pair) ? undefined : own)
    if (accent !== undefined) {
      add(pair, accent, '')
      count.found++
    } else if (!known.has(pair)) {
      const likely = compounds.workOut(pair)
      if (likely === undefined) continue
      add(pair, likely, LIKELY)
      count.likely++
    }
  }
  return count
}

/**
 * Writes the accents into `to`. `from` holds the folders unidic, with sys.dic and BSD, and
 * open-jtalk, with naist-jdic.csv and COPYING.
 */
export async function buildAccents(from: string, to: string, jmdict: JMdict, problems: string[]) {
  const [unidic, openJTalk] = [join(from, 'unidic'), join(from, 'open-jtalk')]
  const unclear = new Set<string>()
  const words = readUnidic(features(readFileSync(join(unidic, 'sys.dic'))), unclear)
  const spoken = readOpenJTalk(readFileSync(join(openJTalk, 'naist-jdic.csv'), 'utf8'))
  const { found, likely } = addCompounds(words, spoken, pairsOf(jmdict), unclear)
  const data = packDictionary<StoredAccent>(
    'ja',
    words.size,
    [...words].map(([word, accents]) => [word, ...accents]),
  )
  const { header, blocks } = openDictionary(data)
  const first = header.blocks.map(([key]) => key)
  const read = async (key: string) => {
    const block = blocks[blockFor(key, first)]
    return block && unpackBlock<StoredAccent>(block).get(key)
  }
  for (const [word, reading, wanted] of CHECKS) {
    const said = await accentsOf({ word, ...(reading && { reading }) }, read)
    const result = said
      .map(({ kana, accents, likely }) => `${kana} ${accents}${likely ? '?' : ''}`)
      .join(' ')
    if (result !== wanted) problems.push(`The accent of ${word} is "${result}", not "${wanted}"`)
  }
  copyFileSync(join(unidic, 'BSD'), join(to, 'unidic-notice.txt'))
  copyFileSync(join(openJTalk, 'COPYING'), join(to, 'open-jtalk-notice.txt'))
  const sha256 = createHash('sha256').update(data).digest('hex')
  const file = `ja-accents-${sha256.slice(0, 10)}.dogear`
  writeFileSync(join(to, file), data)
  console.log(
    `Japanese accents  ${(data.length / 1e6).toFixed(1)} MB  ${words.size} words, ${found} from Open JTalk, ${likely} worked out`,
  )
  const entry: CatalogEntry = { lang: 'ja', file, size: data.length, sha256, words: words.size }
  return entry
}
