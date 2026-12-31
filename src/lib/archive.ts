// Opens the archives that dictionaries come in. Zip files are read piece by piece, since the
// pictures in them can be far bigger than the text.
import { gunzipSync, inflateSync } from 'fflate'

/** A file that may still have to be unpacked. */
export interface Packed {
  name: string
  /** How much of the chosen file it takes up, to show how far reading is. */
  size: number
  read(): Promise<Uint8Array>
}

export const DAMAGED = 'This file is damaged. Try to download it again.'
/** No single file inside a dictionary comes near this, and a phone could not hold it. */
const MOST = 1_500_000_000
const TOO_BIG = 'This dictionary is too big to open here.'

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())
const viewOf = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength)

/** Runs a step of unpacking, and says in plain words when the data makes no sense. */
function unpack<T>(work: () => T): T {
  try {
    return work()
  } catch (error) {
    if (error instanceof RangeError) throw new Error(TOO_BIG, { cause: error })
    throw new Error(DAMAGED, { cause: error })
  }
}

async function openZip(file: Blob): Promise<Packed[]> {
  // The list of files is at the end, before a comment of at most 64 KB.
  const tail = await bytesOf(file.slice(Math.max(0, file.size - 65_557)))
  const end = viewOf(tail)
  let at = tail.length - 22
  while (at >= 0 && end.getUint32(at, true) !== 0x06054b50) at--
  if (at < 0) throw new Error(DAMAGED)
  const length = end.getUint32(at + 12, true)
  const start = end.getUint32(at + 16, true)
  if (start === 0xffffffff) throw new Error(TOO_BIG)
  if (start + length > file.size) throw new Error(DAMAGED)

  const list = await bytesOf(file.slice(start, start + length))
  const view = viewOf(list)
  const files: Packed[] = []
  for (let n = 0; n + 46 <= list.length; ) {
    if (view.getUint32(n, true) !== 0x02014b50) throw new Error(DAMAGED)
    const locked = view.getUint16(n + 8, true) & 1
    const method = view.getUint16(n + 10, true)
    const packed = view.getUint32(n + 20, true)
    const size = view.getUint32(n + 24, true)
    const nameEnd = n + 46 + view.getUint16(n + 28, true)
    const header = view.getUint32(n + 42, true)
    const name = new TextDecoder().decode(list.subarray(n + 46, nameEnd)).replaceAll('\\', '/')
    n = nameEnd + view.getUint16(n + 30, true) + view.getUint16(n + 32, true)
    if (name.endsWith('/')) continue
    files.push({
      name,
      size: packed,
      async read() {
        if (locked) throw new Error('This file is locked with a password. Unpack it first.')
        if (size > MOST) throw new Error(TOO_BIG)
        if (method !== 0 && method !== 8) {
          throw new Error('This zip file is packed in an unusual way. Unpack it and zip it again.')
        }
        const head = await bytesOf(file.slice(header, header + 30))
        if (head.length < 30) throw new Error(DAMAGED)
        const names = viewOf(head)
        const from = header + 30 + names.getUint16(26, true) + names.getUint16(28, true)
        const data = await bytesOf(file.slice(from, from + packed))
        if (data.length !== packed) throw new Error(DAMAGED)
        if (method === 0) return data
        return unpack(() => inflateSync(data, { out: new Uint8Array(size) }))
      },
    })
  }
  return files
}

const text = (data: Uint8Array) => new TextDecoder().decode(data).replace(/\0.*$/s, '')

/** Whether this is the start of a tar archive. */
const isTar = (data: Uint8Array) => text(data.subarray(257, 262)) === 'ustar'

function openTar(data: Uint8Array): Packed[] {
  const files: Packed[] = []
  let longName = ''
  for (let at = 0; at + 512 <= data.length && data[at] !== 0; ) {
    const head = data.subarray(at, at + 512)
    const size = Number.parseInt(text(head.subarray(124, 136)).trim() || '0', 8)
    if (!Number.isFinite(size) || at + 512 + size > data.length) throw new Error(DAMAGED)
    const content = data.subarray(at + 512, at + 512 + size)
    at += 512 + Math.ceil(size / 512) * 512
    const kind = String.fromCharCode(head[156] || 48)
    // Names that don't fit come in an entry of their own, in one of two ways.
    if (kind === 'L') longName = text(content)
    else if (kind === 'x') longName = /^\d+ path=(.*)$/m.exec(text(content))?.[1] ?? longName
    else {
      const prefix = text(head.subarray(345, 500))
      const name = longName || (prefix && `${prefix}/`) + text(head.subarray(0, 100))
      if (kind === '0') files.push({ name, size, read: async () => content })
      longName = ''
    }
  }
  return files
}

async function unxz(file: Blob): Promise<Uint8Array> {
  const xz = await import('xz-decompress')
  // Bundlers and Node don't agree on where an older kind of module keeps its things.
  const { XzReadableStream } =
    'XzReadableStream' in xz ? xz : (xz as { default: typeof xz }).default
  try {
    return await bytesOf(await new Response(new XzReadableStream(file.stream())).blob())
  } catch (error) {
    throw new Error(DAMAGED, { cause: error })
  }
}

async function unbzip(file: Blob): Promise<Uint8Array> {
  const { default: bz2 } = await import('bz2')
  const data = await bytesOf(file)
  return unpack(() => bz2.decompress(data, true))
}

export const gunzip = (data: Uint8Array) => unpack(() => gunzipSync(data))

const starts = (data: Uint8Array, ...bytes: number[]) => bytes.every((b, i) => data[i] === b)

/** What is in an archive. Null when the file is no archive, or one packed file by itself. */
export async function openArchive(file: File): Promise<Packed[] | null> {
  const head = await bytesOf(file.slice(0, 512))
  if (starts(head, 0x50, 0x4b)) return openZip(file)
  if (isTar(head)) return openTar(await bytesOf(file))
  if (starts(head, 0x1f, 0x8b)) {
    if (!/\.(tgz|tar\.gz)$/i.test(file.name)) return null
    return openTar(gunzip(await bytesOf(file)))
  }
  if (starts(head, 0xfd, 0x37, 0x7a, 0x58, 0x5a)) return openTar(await unxz(file))
  if (starts(head, 0x42, 0x5a, 0x68)) return openTar(await unbzip(file))
  if (starts(head, 0x37, 0x7a, 0xbc, 0xaf) || starts(head, 0x52, 0x61, 0x72, 0x21)) {
    throw new Error(
      "Dogear can't open 7z and rar files. Unpack it first, then choose what's in it.",
    )
  }
  return null
}
