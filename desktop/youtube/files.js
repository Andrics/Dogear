// Showing the page a file from this computer, whole or in part. Moving to another place in a
// video asks for a part.
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { Readable } from 'node:stream'

/** @type {Record<string, string>} */
const TYPES = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4a': 'audio/mp4' }

/** @param {string | null} header @param {number} size */
export function rangeOf(header, size) {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header ?? '') ?? []
  if (!from && !to) return null
  const start = from ? Number(from) : Math.max(0, size - Number(to))
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1
  return { start, end }
}

/** @param {string} folder @param {string} name @param {Request} request */
export async function serveFile(folder, name, request) {
  const type = TYPES[extname(name)]
  // Only what lies in this folder itself.
  if (!type || basename(name) !== name || /[\\/]/.test(name)) {
    return new Response('Not found', { status: 404 })
  }
  const path = join(folder, name)
  const found = await stat(path).catch(() => null)
  if (!found?.isFile()) return new Response('Not found', { status: 404 })
  const { size } = found
  const range = rangeOf(request.headers.get('range'), size)
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes' }
  if (range && (range.start >= size || range.start > range.end)) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  }
  const { start, end } = range ?? { start: 0, end: size - 1 }
  const body =
    request.method === 'HEAD' || size === 0
      ? null
      : /** @type {ReadableStream} */ (Readable.toWeb(createReadStream(path, { start, end })))
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      ...headers,
      'Content-Length': String(size === 0 ? 0 : end - start + 1),
      ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
    },
  })
}
