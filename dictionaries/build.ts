// Makes the dictionaries that Dogear offers for download, and refuses to finish when a word
// everyone would look up is missing.
//
//   node dictionaries/build.ts <folder with the originals> <folder for the results>
//
// The originals are jmdict.json, cedict.txt, raw-wiktextract-data.jsonl.gz and the folders
// lindera-ipadic, unidic, open-jtalk and forms. See
// .github/workflows/dictionaries.yml for where they come from.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import {
  blockFor,
  type Catalog,
  type CatalogEntry,
  FORMAT,
  openDictionary,
  unpackBlock,
} from '../src/lib/dictfile.ts'
import { LANGUAGES } from '../src/lib/languages.ts'
import { lookUpOffline } from '../src/lib/offline.ts'
import { buildAccents } from './accents.ts'
import { CHECKS } from './checks.ts'
import { Collection } from './collection.ts'
import { buildForms } from './forms.ts'
import {
  type JMdict,
  readCedict,
  readJMdict,
  readWiktionary,
  readWiktionaryLine,
  type WiktionaryEntry,
} from './sources.ts'
import { buildSplitter } from './splitter.ts'

const [from, to] = process.argv.slice(2)
if (!from || !to) throw new Error('Say where the originals are and where the results go.')
const parts = join(to, 'parts')
mkdirSync(parts, { recursive: true })

const catalog: CatalogEntry[] = []
const problems: string[] = []

async function finish(collection: Collection) {
  const { lang } = collection
  const data = collection.pack()
  const { header, blocks } = openDictionary(data)
  const first = header.blocks.map(([key]) => key)
  const read = async (key: string) => {
    const block = blocks[blockFor(key, first)]
    return block && unpackBlock(block).get(key)
  }
  for (const [text, meaning] of CHECKS[lang] ?? []) {
    const found = await lookUpOffline(text, '', lang, read)
    const definitions = found.flatMap((e) => e.senses.flatMap((s) => s.definitions))
    if (!definitions.some((d) => d.toLowerCase().includes(meaning))) {
      problems.push(`${lang}: "${text}" should mean "${meaning}", but found ${definitions}`)
    }
  }
  const sha256 = createHash('sha256').update(data).digest('hex')
  // A name of its own for every edition, so nobody gets half of one and half of another.
  const file = `${lang}-${sha256.slice(0, 10)}.dogear`
  writeFileSync(join(to as string, file), data)
  catalog.push({ lang, file, size: data.length, sha256, words: collection.size })
  console.log(`${lang}  ${(data.length / 1e6).toFixed(1)} MB  ${collection.size} words`)
}

const japanese = new Collection('ja')
const jmdict: JMdict = JSON.parse(readFileSync(join(from, 'jmdict.json'), 'utf8'))
readJMdict(jmdict, japanese)
await finish(japanese)

// They come first after the dictionary, so that a problem shows before the long part.
const splitters = [await buildSplitter(join(from, 'lindera-ipadic'), to, problems)]
const accents = [await buildAccents(from, to, jmdict, problems)]
const forms = await buildForms(join(from, 'forms'), to, problems)

const chinese = new Collection('zh')
readCedict(readFileSync(join(from, 'cedict.txt'), 'utf8'), chinese)
await finish(chinese)

// All languages of Wiktionary come in one file that is far too big for memory, so its entries
// are first sorted into a small file for each language.
const others = LANGUAGES.filter((l) => l.code !== 'ja' && l.code !== 'zh')
const langOf = new Map(others.flatMap((l) => (l.wiktionary ?? [l.code]).map((c) => [c, l.code])))
const partOf = (lang: string) => join(parts, `${lang}.jsonl`)
const waiting = new Map<string, string[]>()
const flush = (lang: string) => {
  appendFileSync(partOf(lang), (waiting.get(lang) ?? []).join(''))
  waiting.set(lang, [])
}
const unpack = spawn('gzip', ['-dc', join(from, 'raw-wiktextract-data.jsonl.gz')], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
const unpacked = new Promise<void>((resolve, reject) => {
  unpack.on('error', reject)
  unpack.on('close', (code) => (code ? reject(new Error('The download is damaged')) : resolve()))
})
for await (const line of createInterface({ input: unpack.stdout })) {
  const found = readWiktionaryLine(line)
  const lang = found && langOf.get(found.code)
  if (!lang) continue
  const lines = waiting.get(lang) ?? []
  waiting.set(lang, lines)
  lines.push(`${JSON.stringify(found.entry)}\n`)
  if (lines.length >= 5000) flush(lang)
}
await unpacked
for (const lang of waiting.keys()) flush(lang)

for (const { code } of others) {
  if (!existsSync(partOf(code))) {
    problems.push(`${code}: no words at all`)
    continue
  }
  const entries: WiktionaryEntry[] = []
  for await (const line of createInterface({
    input: createReadStream(partOf(code)),
  })) {
    entries.push(JSON.parse(line))
  }
  // One language that fails shouldn't hide what is wrong with the others.
  try {
    const collection = new Collection(code)
    readWiktionary(entries, collection)
    await finish(collection)
  } catch (error) {
    problems.push(`${code}: ${error}`)
  }
}
rmSync(parts, { recursive: true })

const total = catalog.reduce((n, d) => n + d.size, 0)
console.log(`All together ${(total / 1e6).toFixed(0)} MB`)
const offers: Catalog = { format: FORMAT, dictionaries: catalog, splitters, accents, forms }
writeFileSync(join(to, 'catalog.json'), JSON.stringify(offers))
if (problems.length > 0) throw new Error(`Not good enough to publish:\n${problems.join('\n')}`)
