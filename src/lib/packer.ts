// Sorts and packs a dictionary of any size without holding all of it at once. Entries are put
// away in sorted, compressed runs, which are then read side by side and merged.
import { deflateSync, inflateSync } from 'fflate'
import type { Reference, StoredItem, StoredWord } from './dictfile.ts'

/** Comes after the words, and the last kind only counts when a key has nothing else. */
const WORD = 0
const LINK = 1
const SPARE = 2
type Row = [key: string, kind: number, score: number, order: number, item: StoredItem]

const RUN_CHARACTERS = 12_000_000
const BLOCK_CHARACTERS = 48_000
/** A few keys of some dictionaries have hundreds of entries, and nobody sees past the first. */
const MOST_ITEMS = 24

export interface PackedWords {
  words: number
  size: number
  firstKeys: string[]
  blocks: Uint8Array<ArrayBuffer>[]
}

const compare = (a: Row, b: Row) =>
  a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1] || b[2] - a[2] || a[3] - b[3]

const encode = (parts: string[], level: 1 | 6) =>
  deflateSync(new TextEncoder().encode(`[${parts.join(',')}]`), { level })

class Run {
  private chunks: (Uint8Array | undefined)[] = []
  private at = 0
  private rows: Row[] = []
  private n = 0

  constructor(rows: Row[]) {
    let open: string[] = []
    let length = 0
    for (const row of rows) {
      const json = JSON.stringify(row)
      open.push(json)
      length += json.length
      if (length < BLOCK_CHARACTERS) continue
      this.chunks.push(encode(open, 1))
      open = []
      length = 0
    }
    if (open.length > 0) this.chunks.push(encode(open, 1))
    this.load()
  }

  private load() {
    const chunk = this.chunks[this.at]
    // What has been read is let go, so that merging never needs the dictionary twice.
    this.chunks[this.at++] = undefined
    this.rows = chunk ? JSON.parse(new TextDecoder().decode(inflateSync(chunk))) : []
    this.n = 0
  }

  get key(): string | undefined {
    return this.rows[this.n]?.[0]
  }

  next(): Row {
    const row = this.rows[this.n++] as Row
    if (this.n >= this.rows.length) this.load()
    return row
  }
}

/** One entry of each word, with everything the dictionary says about it, best known first. */
function combine(rows: Row[]): StoredItem[] {
  rows.sort(compare)
  const words = new Map<string, StoredWord>()
  const links = new Map<string, Reference>()
  for (const [, kind, , , item] of rows) {
    if (Array.isArray(item)) {
      if (kind !== SPARE || words.size === 0) links.set(JSON.stringify(item), item)
      continue
    }
    const id = `${item.w}\n${item.r ?? ''}`
    const there = words.get(id)
    if (!there) {
      words.set(id, item)
      continue
    }
    for (const sense of item.s) {
      const last = there.s.at(-1)
      if (last?.[0] === sense[0]) {
        for (const line of sense.slice(1)) if (!last.includes(line, 1)) last.push(line)
      } else there.s.push(sense)
    }
    if (item.c) there.c = [...new Set([...(there.c ?? []), ...item.c])]
  }
  return [...words.values(), ...links.values()].slice(0, MOST_ITEMS)
}

export class Packer {
  /** Whether any word says how it bends. */
  classes = false
  words = 0
  private runs: Run[] = []
  private rows: Row[] = []
  private characters = 0
  private order = 0

  private put(key: string, kind: number, score: number, item: StoredItem, size: number) {
    if (!key) return
    this.rows.push([key, kind, score, this.order++, item])
    this.characters += size + key.length + 40
    if (this.characters >= RUN_CHARACTERS) this.close()
  }

  private close() {
    if (this.rows.length > 0) this.runs.push(new Run(this.rows.sort(compare)))
    this.rows = []
    this.characters = 0
  }

  add(key: string, word: StoredWord, score = 0) {
    if (word.c) this.classes = true
    let size = word.w.length
    for (const sense of word.s) for (const line of sense) size += line.length + 3
    this.words++
    this.put(key, WORD, score, word, size)
  }

  /** Lets a word be found under another key too. */
  refer(key: string, to: Reference, score = 0) {
    if (key !== to[0]) this.put(key, LINK, score, to, to[0].length)
  }

  /** The same, but only when nothing else is found there. */
  spare(key: string, to: Reference) {
    if (key !== to[0]) this.put(key, SPARE, 0, to, to[0].length)
  }

  /** `onProgress` gets a share from 0 to 1. */
  finish(onProgress: (done: number) => void = () => {}): PackedWords {
    this.close()
    const { runs } = this
    const packed: PackedWords = { words: 0, size: 0, firstKeys: [], blocks: [] }
    let open: string[] = []
    let first = ''
    let length = 0
    let seen = 0
    const close = () => {
      if (open.length === 0) return
      const block = encode(open, 6) as Uint8Array<ArrayBuffer>
      packed.firstKeys.push(first)
      packed.blocks.push(block)
      packed.size += block.length
      open = []
      length = 0
      onProgress(seen / this.order)
    }
    for (;;) {
      let key: string | undefined
      for (const run of runs) {
        if (run.key !== undefined && (key === undefined || run.key < key)) key = run.key
      }
      if (key === undefined) break
      const rows: Row[] = []
      for (const run of runs) while (run.key === key) rows.push(run.next())
      seen += rows.length
      const items = combine(rows)
      packed.words += items.filter((item) => !Array.isArray(item)).length
      const json = JSON.stringify([key, ...items])
      if (open.length === 0) first = key
      open.push(json)
      length += json.length
      if (length >= BLOCK_CHARACTERS) close()
    }
    close()
    return packed
  }
}
