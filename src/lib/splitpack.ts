// The format of the download that splits Japanese into words: the analyser, its dictionary and
// their licences, each compressed on its own. `dictionaries/splitter.ts` writes these files.

export const PACK_FORMAT = 1

/** The version of Lindera this app works with. Its program and dictionary must be the same one. */
export const ENGINE = '7.4.3'

export const PARTS = [
  'lindera_wasm_bg.wasm',
  'metadata.json',
  'dict.trie',
  'dict.valsidx',
  'dict.vals',
  'dict.wordsidx',
  'dict.words',
  'matrix.mtx',
  'char_def.bin',
  'unk.bin',
] as const
export type PackParts = Record<(typeof PARTS)[number], Uint8Array<ArrayBuffer>>

export interface PackEntry {
  lang: string
  file: string
  /** The version of the analyser inside. */
  engine: string
  /** Bytes to download, and also what it takes up afterwards. */
  size: number
  sha256: string
}

interface PackHeader {
  format: number
  engine: string
  /** Name, packed length and full length of each part, in order. */
  parts: [string, number, number][]
}

async function pass(
  data: Uint8Array<ArrayBuffer>,
  through: CompressionStream | DecompressionStream,
): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([data]).stream().pipeThrough(through)
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function makePack(
  parts: [name: string, data: Uint8Array<ArrayBuffer>][],
  engine = ENGINE,
): Promise<Uint8Array<ArrayBuffer>> {
  const packed = await Promise.all(
    parts.map(([, data]) => pass(data, new CompressionStream('gzip'))),
  )
  const header: PackHeader = {
    format: PACK_FORMAT,
    engine,
    parts: parts.map(([name, data], i) => [name, packed[i]?.length ?? 0, data.length]),
  }
  const head = new TextEncoder().encode(JSON.stringify(header))
  const start = new Uint8Array(4)
  new DataView(start.buffer).setUint32(0, head.length)
  return new Uint8Array(await new Blob([start, head, ...packed]).arrayBuffer())
}

export function packHeader(pack: Uint8Array): { header: PackHeader; start: number } {
  const start = 4 + new DataView(pack.buffer, pack.byteOffset, pack.byteLength).getUint32(0)
  const header: PackHeader = JSON.parse(new TextDecoder().decode(pack.subarray(4, start)))
  if (header.format !== PACK_FORMAT) throw new Error('This needs a newer version of Dogear.')
  return { header, start }
}

/** Unpacks what the analyser needs. The licences are only there to go along with it. */
export async function openPack(pack: Uint8Array<ArrayBuffer>): Promise<PackParts> {
  const { header, start } = packHeader(pack)
  const wanted = new Set<string>(PARTS)
  const parts: Record<string, Uint8Array<ArrayBuffer>> = {}
  let at = start
  await Promise.all(
    header.parts.map(async ([name, length, full]) => {
      const packed = pack.subarray(at, at + length)
      at += length
      if (!wanted.has(name)) return
      const part = await pass(packed, new DecompressionStream('gzip'))
      if (part.length !== full) throw new Error(DAMAGED)
      parts[name] = part
    }),
  )
  if (PARTS.some((name) => !parts[name])) throw new Error(DAMAGED)
  return parts as PackParts
}

const DAMAGED = 'The download is damaged. Remove it and download it again.'
