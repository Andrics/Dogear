// Takes the pitch accents of Japanese words out of UniDic, whose dictionary for MeCab lists one
// for most words, and packs them for the app.
import { createHash } from 'node:crypto'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { accentsOf, type StoredAccent } from '../src/lib/accents.ts'
import {
  blockFor,
  type CatalogEntry,
  openDictionary,
  packDictionary,
  unpackBlock,
} from '../src/lib/dictfile.ts'
import { toHiragana } from '../src/lib/morphemes.ts'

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
]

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

export function readUnidic(rows: Iterable<string[]>): Map<string, StoredAccent[]> {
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
      if (said.length > 1 && all.length > 2) continue
      accents.push([kana === toHiragana(word) ? '' : kana, ...all])
    }
    if (accents.length > 0) out.set(word, accents)
  }
  return out
}

/** Writes the accents into `to`. `from` holds sys.dic and BSD of UniDic. */
export async function buildAccents(from: string, to: string, problems: string[]) {
  const words = readUnidic(features(readFileSync(join(from, 'sys.dic'))))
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
    const result = said.map(({ kana, accents }) => `${kana} ${accents}`).join(' ')
    if (result !== wanted) problems.push(`The accent of ${word} is "${result}", not "${wanted}"`)
  }
  copyFileSync(join(from, 'BSD'), join(to, 'unidic-notice.txt'))
  const sha256 = createHash('sha256').update(data).digest('hex')
  const file = `ja-accents-${sha256.slice(0, 10)}.dogear`
  writeFileSync(join(to, file), data)
  console.log(`Japanese accents  ${(data.length / 1e6).toFixed(1)} MB  ${words.size} words`)
  const entry: CatalogEntry = { lang: 'ja', file, size: data.length, sha256, words: words.size }
  return entry
}
