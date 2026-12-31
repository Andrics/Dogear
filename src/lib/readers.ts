// Reads the dictionaries people bring themselves: Yomitan's, StarDict's, and plain tables.

import { DAMAGED, gunzip, openArchive, type Packed } from './archive.ts'
import type { WordClass } from './dictfile.ts'
import { decodeText } from './importers.ts'
import { isLanguage } from './languages.ts'
import { kindOfWord, linesOfMarkup, linesOfText, type Meaning, meaningsOf } from './markup.ts'
import { type PackedWords, Packer } from './packer.ts'
import { dictionaryKey } from './text.ts'

export interface OwnDictionary extends PackedWords {
  name: string
  lang: string
  /** It is Japanese and never says how its words bend. */
  unclassed: boolean
}

/** How far it is, from 0 to 1. */
export type Progress = (done: number) => void

type Source = (lang: string, onProgress: Progress) => Promise<OwnDictionary>

/** Reading takes about this share of the time, and sorting and packing the rest. */
const READING = 0.75

const TOO_LONG = 1500
const MOST_LINES = 40

/** Keeps an entry to a size that a panel can show. Some hold a whole article. */
function trim(lines: string[]): string[] {
  const short = lines
    .slice(0, MOST_LINES)
    .map((line) => (line.length > TOO_LONG ? `${line.slice(0, TOO_LONG)}…` : line))
  return [...new Set(short)]
}

const senses = (meanings: Meaning[]): [string, ...string[]][] =>
  meanings
    .filter(({ lines }) => lines.length > 0)
    .map(({ partOfSpeech, lines }) => [partOfSpeech, ...trim(lines)])

async function finish(packer: Packer, name: string, lang: string, onProgress: Progress) {
  const packed = packer.finish((done) => onProgress(READING + done * (1 - READING)))
  if (packed.words === 0) throw new Error(`There are no words with meanings in "${name}".`)
  return { ...packed, name, lang, unclassed: lang === 'ja' && !packer.classes }
}

const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

// Yomitan

function parse(data: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(data).replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(DAMAGED, { cause: error })
  }
}

const rowsOf = async (file: Packed): Promise<unknown[][]> => {
  const rows = parse(await file.read())
  if (!Array.isArray(rows)) throw new Error(DAMAGED)
  return rows.filter(Array.isArray)
}

/** Some name the language in another way than Dogear does. */
const OTHER_CODES: Record<string, string> = { no: 'nb', nn: 'nb', cmn: 'zh', jpn: 'ja' }

function classesOf(rules: unknown): WordClass[] {
  const found = new Set<WordClass>()
  for (const rule of String(rules ?? '').split(/\s+/)) {
    if (rule === 'adj-i') found.add('adj')
    else {
      const kind = /^(v1|v5|vs|vk)/.exec(rule)?.[1] as WordClass | undefined
      if (kind) found.add(kind)
    }
  }
  return [...found]
}

function yomitan(files: Packed[], index: Packed): Source {
  return async (chosen, onProgress) => {
    const about = parse(await index.read()) as Record<string, unknown> | null
    if (typeof about?.title !== 'string') throw new Error(DAMAGED)
    const name = about.title.trim() || 'Dictionary'
    const code = String(about.sourceLanguage ?? '')
    const own = OTHER_CODES[code] ?? code
    const lang = isLanguage(own) ? own : chosen
    const version = Number(about.format ?? about.version)

    const place = folder(index.name)
    const banks = (kind: string) =>
      files.filter(
        (f) => folder(f.name) === place && f.name.slice(place.length).startsWith(`${kind}_bank_`),
      )
    const terms = banks('term')
    if (terms.length === 0) {
      throw new Error(
        `"${name}" has no meanings of words in it, only things such as frequencies or characters.`,
      )
    }

    const kinds = new Map<string, string>()
    for (const file of banks('tag')) {
      for (const [tag, category, , notes] of await rowsOf(file)) {
        if (category === 'partOfSpeech') kinds.set(String(tag), kindOfWord(notes || tag))
      }
    }

    const packer = new Packer()
    const total = terms.reduce((n, f) => n + f.size, 0) || 1
    let read = 0
    for (const file of terms) {
      for (const row of await rowsOf(file)) addTerm(packer, row, version, lang, kinds)
      read += file.size
      onProgress((read / total) * READING)
    }
    return finish(packer, name, lang, onProgress)
  }
}

function addTerm(
  packer: Packer,
  row: unknown[],
  version: number,
  lang: string,
  kinds: Map<string, string>,
) {
  const [term, reading, tags, rules, score] = row
  if (typeof term !== 'string') return
  // The first version had the meanings at the end of the row, one after the other.
  const glossary = version === 1 ? row.slice(5) : row[5]
  if (!Array.isArray(glossary)) return
  const key = dictionaryKey(term, lang)
  const marks = String(tags ?? '').split(/\s+/)
  const rank = Number(score) || 0

  if (marks.includes('forms')) {
    // Only a list of spellings, which says where a rare one is explained.
    const main = glossary.find((form) => typeof form === 'string')
    if (main) packer.spare(key, [dictionaryKey(main, lang)])
    return
  }

  const partOfSpeech = marks.flatMap((tag) => kinds.get(tag) ?? []).join(', ')
  const meanings: Meaning[] = []
  const say = (lines: string[]) => {
    const last = meanings.at(-1)
    if (last?.partOfSpeech === partOfSpeech) last.lines.push(...lines)
    else meanings.push({ partOfSpeech, lines })
  }
  for (const item of glossary) {
    if (typeof item === 'string') say(linesOfText(item))
    // A form of another word: the word, and what kind of form it is.
    else if (Array.isArray(item)) {
      if (typeof item[0] === 'string') packer.refer(key, [dictionaryKey(item[0], lang)], rank)
    } else if (item?.type === 'text') say(linesOfText(String(item.text ?? '')))
    else if (item?.type === 'structured-content') {
      for (const meaning of meaningsOf(item.content)) {
        meanings.push({ ...meaning, partOfSpeech: meaning.partOfSpeech || partOfSpeech })
      }
    }
  }
  const s = senses(meanings)
  if (s.length === 0) return
  const r = typeof reading === 'string' && reading !== term ? reading.trim() : ''
  const c = lang === 'ja' ? classesOf(rules) : []
  packer.add(key, { w: term, ...(r && { r }), s, ...(c.length > 0 && { c }) }, rank)
  if (r && lang === 'ja') packer.refer(dictionaryKey(r, lang), [key, r], rank)
}

// StarDict

const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength)

interface Article {
  reading: string
  lines: string[]
}

/** Takes an article apart into its fields. Sounds, pictures and the like are left out. */
function readArticle(data: Uint8Array, sequence: string): Article {
  const article: Article = { reading: '', lines: [] }
  const decoder = new TextDecoder()
  let at = 0
  for (let n = 0; at < data.length && (!sequence || n < sequence.length); n++) {
    const kind = sequence ? (sequence[n] as string) : String.fromCharCode(data[at++] as number)
    // The last field takes all that is left when the kinds are known beforehand.
    const last = n === sequence.length - 1
    let field: Uint8Array
    if (/[A-Z]/.test(kind)) {
      if (last || at + 4 > data.length) break
      at += 4 + view(data).getUint32(at)
      continue
    }
    const end = last ? -1 : data.indexOf(0, at)
    if (end < 0) {
      field = data.subarray(at)
      at = data.length
    } else {
      field = data.subarray(at, end)
      at = end + 1
    }
    const source = kind === 'l' ? decodeText(field) : decoder.decode(field)
    if (kind === 't' || kind === 'y') article.reading ||= linesOfText(source)[0] ?? ''
    else if (kind === 'm' || kind === 'l') {
      // Links to other words are in braces in dictionaries that came from DICT.
      article.lines.push(...linesOfText(source.replace(/\{([^{}]+)\}/g, '$1')))
    } else if ('hgxkw'.includes(kind)) article.lines.push(...linesOfMarkup(source))
  }
  return article
}

/** Reads words that end in a zero, each with some bytes behind it. */
function* wordList(data: Uint8Array, behind: number): Generator<[word: string, at: number]> {
  const decoder = new TextDecoder()
  for (let at = 0; at < data.length; ) {
    const end = data.indexOf(0, at)
    if (end < 0 || end + 1 + behind > data.length) throw new Error(DAMAGED)
    yield [decoder.decode(data.subarray(at, end)), end + 1]
    at = end + 1 + behind
  }
}

function stardict(files: Packed[], info: Packed): Source {
  return async (lang, onProgress) => {
    const about = new Map<string, string>()
    for (const line of decodeText(await info.read()).split(/\r?\n/)) {
      const at = line.indexOf('=')
      if (at > 0) about.set(line.slice(0, at).trim(), line.slice(at + 1).trim())
    }
    const base = info.name.slice(0, -4)
    const name = about.get('bookname') || base.slice(folder(base).length)

    const read = async (...endings: string[]) => {
      const file = files.find((f) => endings.some((e) => f.name === base + e))
      if (!file) return null
      const data = await file.read()
      return data[0] === 0x1f && data[1] === 0x8b ? gunzip(data) : data
    }
    const index = await read('.idx', '.idx.gz')
    const articles = await read('.dict', '.dict.dz')
    if (!index || !articles) {
      throw new Error(
        `"${name}" is not complete. Choose its .ifo, .idx and .dict files together, or the archive they came in.`,
      )
    }
    const synonyms = await read('.syn', '.syn.gz', '.syn.dz')

    const packer = new Packer()
    const sequence = about.get('sametypesequence') ?? ''
    const wide = about.get('idxoffsetbits') === '64'
    const numbers = view(index)
    const keys: string[] = []
    for (const [word, at] of wordList(index, wide ? 12 : 8)) {
      const start = wide ? Number(numbers.getBigUint64(at)) : numbers.getUint32(at)
      const size = numbers.getUint32(at + (wide ? 8 : 4))
      if (start + size > articles.length) throw new Error(DAMAGED)
      const key = dictionaryKey(word, lang)
      keys.push(key)
      if (keys.length % 5000 === 0) onProgress((at / index.length) * READING)
      // Some give their own title and author as if they were words.
      if (word.startsWith('00database') || word.startsWith('00-database')) continue
      const { reading, lines } = readArticle(articles.subarray(start, start + size), sequence)
      // Many repeat the word above its meaning.
      const others = lines.filter((line) => line !== word)
      const s = senses([{ partOfSpeech: '', lines: others.length > 0 ? others : lines }])
      if (s.length === 0) continue
      const r = reading === word ? '' : reading
      packer.add(key, { w: word, ...(r && { r }), s })
      if (r && lang === 'ja') packer.refer(dictionaryKey(r, lang), [key, r])
    }
    if (synonyms) {
      const targets = view(synonyms)
      for (const [word, at] of wordList(synonyms, 4)) {
        const target = keys[targets.getUint32(at)]
        if (target) packer.refer(dictionaryKey(word, lang), [target])
      }
    }
    return finish(packer, name, lang, onProgress)
  }
}

// Tables

/** One word on each line, and its meanings after a tab. */
function table(file: Packed): Source {
  return async (lang, onProgress) => {
    const name = file.name.slice(folder(file.name).length).replace(/\.[^.]+$/, '')
    const rows = decodeText(await file.read())
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      // Anki starts its files with lines such as "#separator:tab".
      .filter((line) => line.trim() && !/^#[a-z ]+:/i.test(line))
    const packer = new Packer()
    let without = 0
    rows.forEach((row, n) => {
      const [first = '', ...columns] = row.split('\t')
      const word = linesOfMarkup(first)[0]
      const lines = columns.flatMap((c) =>
        linesOfMarkup(c.replace(/^"(.*)"$/, '$1').replaceAll('\\n', '\n')),
      )
      const s = senses([{ partOfSpeech: '', lines }])
      if (!word || s.length === 0) without++
      else packer.add(dictionaryKey(word, lang), { w: word, s })
      if (n % 5000 === 0) onProgress((n / rows.length) * READING)
    })
    if (without > rows.length / 2) {
      throw new Error(
        `"${file.name}" is not a list of words. Each line needs a word, a tab and its meaning.`,
      )
    }
    return finish(packer, name, lang, onProgress)
  }
}

// Finding out what was chosen

const loose = (file: File): Packed => ({
  name: file.name,
  size: file.size,
  read: async () => new Uint8Array(await file.arrayBuffer()),
})

function sourcesIn(files: Packed[]): Source[] {
  const visible = files.filter((f) => !/(^|\/)(__MACOSX\/|\._)/.test(f.name))
  const named = (pattern: RegExp) => visible.filter((f) => pattern.test(f.name))
  const indexes = named(/(^|\/)index\.json$/)
  if (indexes.length > 0) return indexes.map((f) => yomitan(visible, f))
  const infos = named(/\.ifo$/i)
  if (infos.length > 0) return infos.map((f) => stardict(visible, f))
  return named(/\.(tsv|tab|txt)$/i)
    .filter((f) => !/(^|\/)(readme|licen[sc]e|copying|authors)[^/]*$/i.test(f.name))
    .map(table)
}

const UNKNOWN =
  'Dogear knows Yomitan dictionaries (.zip), StarDict dictionaries (.zip, .tar.xz, .tar.bz2, .tar.gz, or their .ifo, .idx and .dict files together), and lists of words with tabs (.tsv, .txt).'

/** Reads every dictionary in the chosen files, one after the other. */
export async function* readDictionaries(
  files: File[],
  lang: string,
  onProgress: Progress,
): AsyncGenerator<OwnDictionary> {
  const sources: Source[] = []
  const alone: Packed[] = []
  for (const file of files) {
    const inside = await openArchive(file)
    if (!inside) {
      alone.push(loose(file))
      continue
    }
    const found = sourcesIn(inside)
    if (found.length === 0) throw new Error(`There is no dictionary in "${file.name}". ${UNKNOWN}`)
    sources.push(...found)
  }
  if (alone.length > 0) {
    const found = sourcesIn(alone)
    if (found.length === 0) {
      const half = alone.find((f) => /\.(idx|dict|syn)(\.\w+)?$/i.test(f.name))
      throw new Error(
        half
          ? 'A StarDict dictionary has several files. Choose its .ifo, .idx and .dict files together.'
          : `"${alone[0]?.name}" is no dictionary that Dogear can read. ${UNKNOWN}`,
      )
    }
    sources.push(...found)
  }
  for (const [n, source] of sources.entries()) {
    yield await source(lang, (done) => onProgress((n + done) / sources.length))
  }
}
