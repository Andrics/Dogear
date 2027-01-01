// Finds when each sentence of a classic book is read in its LibriVox recording. It takes hours
// for all of them, so it is run by hand, one book at a time, and what it finds is kept in
// stories/books:
//
//   node stories/matchbooks.ts <folder with the engine and models> <language>-<book> <results>
//
// The folder holds `engine/sherpa-onnx.node`, `vad.onnx`, `parakeet` and `turbo`, as listed in
// src/listening/data/models.json. It needs ffmpeg. For a part of a long book, set FIRST to the
// number of a recording and COUNT to how many.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { startEngine } from '../desktop/listening/engine.js'
import { loadHanzi } from '../src/lib/hanzi.ts'
import { language } from '../src/lib/languages.ts'
import { listen, RATE } from '../src/listening/listen.ts'
import { codeFor, modelsFor } from '../src/listening/models.ts'
import type { Piece } from '../src/listening/timing.ts'
import { type BookSource, matchBook, type Sound } from './books.ts'
import { type FindLetter, readAozora, readGutenberg, readWikisource } from './booktext.ts'

const [tools = '', wanted = '', results = '', work = join(results, 'work')] = process.argv.slice(2)
const sources: BookSource[] = JSON.parse(
  readFileSync(join(import.meta.dirname, 'books.json'), 'utf8'),
)
const book = sources.find((b) => `${b.lang}-${b.id}` === wanted)
if (!book) throw new Error(`There is no book ${wanted} in books.json`)
mkdirSync(work, { recursive: true })

const pause = (seconds: number) => new Promise((done) => setTimeout(done, seconds * 1000))

async function get(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const problem = await fetch(url, { headers: { 'User-Agent': 'audiobook-text-matcher' } }).then(
      (response) => (response.ok ? response : new Error(`${url} answered ${response.status}`)),
      (error: Error) => error,
    )
    if (problem instanceof Response) return problem
    if (attempt === 6) throw problem
    await pause(attempt * 15)
  }
}

/** Only Python knows these. */
const findLetter: FindLetter = (plane, row, cell) =>
  execFileSync('python3', [
    '-c',
    "import sys; p, r, c = map(int, sys.argv[1:]); print((bytes([0x8f] * (p - 1)) + bytes([0xa0 + r, 0xa0 + c])).decode('euc_jis_2004'), end='')",
    `${plane}`,
    `${row}`,
    `${cell}`,
  ]).toString()

async function paragraphsOf({ lang, gutenberg, aozora, wikisource }: BookSource) {
  if (gutenberg) {
    const from = `https://www.gutenberg.org/cache/epub/${gutenberg}/pg${gutenberg}.txt`
    return readGutenberg(await (await get(from)).text(), language(lang).unspaced)
  }
  if (aozora) {
    const page = await (await get(`https://www.aozora.gr.jp/cards/${aozora}.html`)).arrayBuffer()
    return readAozora(new TextDecoder('shift_jis').decode(page), findLetter)
  }
  const { pages = [], range } = wikisource ?? {}
  const names = range
    ? Array.from({ length: range[2] - range[1] + 1 }, (_, i) => `${range[0]}${range[1] + i}`)
    : pages
  const paragraphs: string[] = []
  for (const name of names) {
    // Wikisource turns away whoever asks faster.
    if (names.length > 1) await pause(2)
    const query = new URLSearchParams({
      action: 'parse',
      format: 'json',
      prop: 'text',
      redirects: '1',
      page: name,
    })
    const answer = await (await get(`https://${lang}.wikisource.org/w/api.php?${query}`)).json()
    if (answer.parse) paragraphs.push(...readWikisource(answer.parse.text['*']))
    else console.log(`There is no page ${name}`)
  }
  return paragraphs
}

/** A recording in the form that models want, a minute at a time. */
async function* soundOf(file: string): AsyncGenerator<Int16Array> {
  const run = spawn(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-f', 's16le', '-ar', `${RATE}`, '-ac', '1', '-'],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  let rest = Buffer.alloc(0)
  for await (const data of run.stdout) {
    rest = Buffer.concat([rest, data])
    const size = RATE * 2 * 60
    while (rest.length >= size) {
      yield new Int16Array(new Uint8Array(rest.subarray(0, size)).buffer)
      rest = rest.subarray(size)
    }
  }
  yield new Int16Array(new Uint8Array(rest.subarray(0, rest.length & ~1)).buffer)
}

const paragraphs = await paragraphsOf(book)
console.log(`${paragraphs.length} paragraphs, ${paragraphs.join('').length} letters`)

const about = await (await get(`https://archive.org/metadata/${book.archive}`)).json()
interface ArchiveFile {
  name: string
  title?: string
  length: string
  size: string
}
const sounds: Sound[] = (about.files as ArchiveFile[])
  .filter(({ name }) => name.endsWith('_64kb.mp3'))
  .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  .map(({ name, title = '', length, size }) => ({
    file: name,
    title,
    size: Number(size),
    seconds: length.split(':').reduce((all, part) => all * 60 + Number(part), 0),
  }))
const first = Number(process.env.FIRST ?? 1)
sounds.splice(0, first - 1)
sounds.splice(Number(process.env.COUNT ?? sounds.length))
if (sounds.length === 0) throw new Error('There are no recordings')

const [model = 'turbo'] = modelsFor(book.lang, Number.POSITIVE_INFINITY)
if (book.lang === 'zh') await loadHanzi()
const at = (name: string) => resolve(tools, name)
const heard: Piece[][] = []
for (const sound of sounds) {
  const kept = join(work, `${sound.file}.json`)
  if (!existsSync(kept)) {
    const file = join(work, sound.file)
    const url = `https://archive.org/download/${book.archive}/${encodeURIComponent(sound.file)}`
    writeFileSync(file, Buffer.from(await (await get(url)).arrayBuffer()))
    const engine = startEngine({
      library: at('engine/sherpa-onnx.node'),
      vad: at('vad.onnx'),
      model: at(model),
      kind: model === 'parakeet' ? 'parakeet' : 'whisper',
      lang: codeFor(book.lang),
      threads: 4,
    })
    const began = Date.now()
    const pieces = await listen(soundOf(file), engine, { lang: book.lang })
    writeFileSync(kept, JSON.stringify(pieces))
    console.log(
      `${sound.file}: ${Math.round(sound.seconds)} s in ${Math.round((Date.now() - began) / 1000)} s`,
    )
  }
  heard.push(JSON.parse(readFileSync(kept, 'utf8')))
}

const { file, report } = matchBook(book, paragraphs, sounds, heard)
for (const chapter of file.chapters) chapter.place += first - 1
console.log(report.join('\n'))
// One sentence on each line, so that changes can be read.
const text = JSON.stringify(file, null, 1).replace(
  /\[\s+([\d.]+),\s+([\d.]+),\s+("(?:[^"\\]|\\.)*")\s+\]/g,
  '[$1, $2, $3]',
)
writeFileSync(join(results, `${wanted}.json`), `${text}\n`)
