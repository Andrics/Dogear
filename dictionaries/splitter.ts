// Packs the analyser that splits Japanese into words with its dictionary, and tries it out.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startAnalyser } from '../src/lib/analyser.ts'
import { ENGINE, makePack, openPack, PARTS, type PackEntry } from '../src/lib/splitpack.ts'

const engine = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../node_modules/lindera-wasm/${name}`, import.meta.url)))

/** Words as they have to come out, with the romaji of each. */
const CHECKS: [text: string, words: string, romaji: string][] = [
  ['寿司を食べました。', '寿司 を 食べました', 'sushi o tabemashita'],
  ['東京へは行きたくなかった', '東京 へ は 行きたくなかった', 'tōkyō e wa ikitakunakatta'],
  ['先生が本を読んでいる', '先生 が 本 を 読んでいる', 'sensei ga hon o yondeiru'],
]

/** Writes the pack into `to`. `from` holds the unpacked dictionary of the Lindera release. */
export async function buildSplitter(from: string, to: string, problems: string[]) {
  const { version } = JSON.parse(engine('package.json').toString('utf8'))
  if (version !== ENGINE) throw new Error(`The app expects Lindera ${ENGINE}, not ${version}.`)
  const notice = readFileSync(join(from, 'NOTICE.txt'))
  writeFileSync(join(to, 'ipadic-notice.txt'), notice)
  const pack = await makePack([
    ['Lindera license.txt', new Uint8Array(engine('LICENSE'))],
    ['IPADIC notice.txt', new Uint8Array(notice)],
    ...PARTS.map((name): [string, Uint8Array<ArrayBuffer>] => [
      name,
      new Uint8Array(name.endsWith('.wasm') ? engine(name) : readFileSync(join(from, name))),
    ]),
  ])

  const { split, baseOf } = await startAnalyser(await openPack(pack))
  for (const [text, words, romaji] of CHECKS) {
    const found = split(text).filter((w) => /\p{L}/u.test(w.text))
    const result = [found.map((w) => w.text).join(' '), found.map((w) => w.romaji).join(' ')]
    if (result[0] !== words || result[1] !== romaji) {
      problems.push(`Splitting "${text}" gave ${result.join(' / ')}`)
    }
  }

  for (const [form, base] of [
    ['食べました', '食べる'],
    ['高くない', '高い'],
    ['行きたくなかった', '行く'],
    ['先生', '先生'],
  ] as const) {
    if (baseOf(form) !== base) problems.push(`${form} should be a form of ${base}`)
  }

  const sha256 = createHash('sha256').update(pack).digest('hex')
  const file = `ja-words-${ENGINE}-${sha256.slice(0, 10)}.dogear`
  writeFileSync(join(to, file), pack)
  console.log(`Japanese word splitting  ${(pack.length / 1e6).toFixed(1)} MB`)
  const entry: PackEntry = { lang: 'ja', file, engine: ENGINE, size: pack.length, sha256 }
  return entry
}
