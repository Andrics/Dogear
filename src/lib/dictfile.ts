// The format of a downloadable dictionary. Words are sorted and packed in small compressed
// blocks, so a dictionary takes no more room on the device than its download did, and looking
// a word up only unpacks the block it is in. `dictionaries/build.ts` writes these files.
import { deflateSync, inflateSync } from 'fflate'
import type { PackEntry } from './splitpack.ts'

export const FORMAT = 1

/** How a word bends. Only Japanese uses it, to check a guessed base form. */
export type WordClass = 'v1' | 'v5' | 'vs' | 'vk' | 'adj'

export interface StoredWord {
  /** The word as it should be shown. */
  w: string
  /** How it is read, such as kana or pinyin, or how else it is written. */
  r?: string
  /** Part of speech, then the definitions. */
  s: [string, ...string[]][]
  c?: WordClass[]
}

/**
 * Where a word is explained: a key, and which of its words when it isn't all of them, by number,
 * or by reading in the dictionaries people add themselves.
 */
export type Reference = [string, (number | string)?]
export type StoredItem = StoredWord | Reference
export type StoredEntry = [key: string, ...items: StoredItem[]]

export interface DictionaryHeader {
  format: number
  lang: string
  words: number
  /** First key and packed length of each block. */
  blocks: [string, number][]
}

export interface CatalogEntry {
  lang: string
  file: string
  /** Bytes to download, and also what it takes up afterwards. */
  size: number
  sha256: string
  words: number
}

export interface Catalog {
  format: number
  dictionaries: CatalogEntry[]
  /** What splits a language into words, for the ones that need it. */
  splitters?: PackEntry[]
  /** How the pitch of words moves. In the same kind of file, with other things in it. */
  accents?: CatalogEntry[]
  /** Which word each form of a word belongs to. In the same kind of file too. */
  forms?: CatalogEntry[]
}

const BLOCK_CHARACTERS = 48_000

/** Text order that is the same everywhere, unlike alphabetical order. */
const byKey = (a: [string, ...unknown[]], b: [string, ...unknown[]]) =>
  a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0

export function packDictionary<Item = StoredItem>(
  lang: string,
  words: number,
  entries: [key: string, ...items: Item[]][],
): Uint8Array {
  const encoder = new TextEncoder()
  const blocks: [string, number][] = []
  const packed: Uint8Array[] = []
  let open: string[] = []
  let first = ''
  let length = 0
  const close = () => {
    if (open.length === 0) return
    const block = deflateSync(encoder.encode(`[${open.join(',')}]`), { level: 9 })
    blocks.push([first, block.length])
    packed.push(block)
    open = []
    length = 0
  }
  for (const entry of entries.sort(byKey)) {
    const json = JSON.stringify(entry)
    if (open.length === 0) first = entry[0]
    open.push(json)
    length += json.length
    if (length >= BLOCK_CHARACTERS) close()
  }
  close()

  const header: DictionaryHeader = { format: FORMAT, lang, words, blocks }
  const head = encoder.encode(JSON.stringify(header))
  const file = new Uint8Array(4 + head.length + packed.reduce((n, b) => n + b.length, 0))
  new DataView(file.buffer).setUint32(0, head.length)
  file.set(head, 4)
  let at = 4 + head.length
  for (const block of packed) {
    file.set(block, at)
    at += block.length
  }
  return file
}

/** Takes a downloaded file apart, without unpacking the blocks. */
export function openDictionary(file: Uint8Array): {
  header: DictionaryHeader
  blocks: Uint8Array[]
} {
  const start = 4 + new DataView(file.buffer, file.byteOffset, file.byteLength).getUint32(0)
  const header: DictionaryHeader = JSON.parse(new TextDecoder().decode(file.subarray(4, start)))
  if (header.format !== FORMAT) throw new Error('This dictionary needs a newer version of Dogear.')
  let at = start
  // Copies, because storing a view would store the whole file behind it every time.
  const blocks = header.blocks.map(([, length]) => {
    const block = file.slice(at, at + length)
    at += length
    return block
  })
  if (at !== file.length) throw new Error('The dictionary file is damaged.')
  return { header, blocks }
}

export function unpackBlock<Item = StoredItem>(block: Uint8Array): Map<string, Item[]> {
  const entries: [key: string, ...items: Item[]][] = JSON.parse(
    new TextDecoder().decode(inflateSync(block)),
  )
  return new Map(entries.map(([key, ...items]) => [key, items]))
}

/** Which block a key would be in, given the first key of each. -1 when it is before them all. */
export function blockFor(key: string, firstKeys: string[]): number {
  let low = 0
  let high = firstKeys.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((firstKeys[middle] as string) <= key) low = middle + 1
    else high = middle
  }
  return low - 1
}
