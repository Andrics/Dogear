// Getting what listening needs: the engine, which is a library, and a model. None of it is part of
// Dogear, because it's hundreds of megabytes. src/listening/data/models.json has the address, size
// and hash of every file, and nothing else is ever stored or run.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'

/** Without anything arriving for this long, a download has failed. */
const PATIENCE = 60_000

/** @typedef {(url: string, init?: RequestInit) => Promise<Response>} Fetch */
/** @typedef {{ name: string, url: string, size: number, sha256: string, unpack?: string[] }} Item */
/** @typedef {{ fetch: Fetch, signal: AbortSignal, onProgress: (received: number) => void }} How */

/** The words that the page knows. */
export class ListeningError extends Error {
  /** @param {'damaged' | 'space' | 'unreachable' | 'failed' | 'memory'} problem @param {string} [detail] */
  constructor(problem, detail = '') {
    super(problem)
    this.problem = problem
    this.detail = detail
  }
}

/** Files of an archive as npm makes them, by their names inside `package/`. @param {Buffer} packed */
export function unpack(packed) {
  const archive = gunzipSync(packed)
  /** @type {Map<string, Buffer>} */
  const files = new Map()
  for (let at = 0; at + 512 <= archive.length; ) {
    const text = (/** @type {number} */ from, /** @type {number} */ length) =>
      (archive.toString('latin1', at + from, at + from + length).split('\0')[0] ?? '').trim()
    const name = text(0, 100)
    const size = Number.parseInt(text(124, 12), 8) || 0
    const kind = text(156, 1)
    const from = at + 512
    if (name && (kind === '0' || kind === '')) {
      files.set(name.replace(/^package\//, ''), archive.subarray(from, from + size))
    }
    at = from + Math.ceil(size / 512) * 512
  }
  return files
}

/** @param {string} path */
async function hashOf(path) {
  const hash = createHash('sha256')
  for await (const part of createReadStream(path)) hash.update(part)
  return hash.digest('hex')
}

const sizeOf = (/** @type {string} */ path) =>
  stat(path).then(
    (s) => s.size,
    () => 0,
  )

/**
 * A download that lost its connection goes on where it stopped.
 * @param {string} path @param {Item} item @param {How} how
 */
async function get(path, { url, size, sha256 }, { fetch, signal, onProgress }) {
  const part = `${path}.part`
  await mkdir(dirname(path), { recursive: true })
  let received = await sizeOf(part)
  if (received > size) {
    await rm(part)
    received = 0
  }
  if (received < size) {
    const stalled = new AbortController()
    let timer = setTimeout(() => stalled.abort(), PATIENCE)
    const target = await open(part, received ? 'a' : 'w')
    try {
      const response = await fetch(url, {
        cache: 'no-store',
        credentials: 'omit',
        signal: AbortSignal.any([signal, stalled.signal]),
        ...(received && { headers: { Range: `bytes=${received}-` } }),
      })
      if (!response.ok || !response.body) {
        throw new ListeningError('unreachable', `Answered ${response.status}`)
      }
      if (received && response.status !== 206) {
        await target.truncate(0)
        received = 0
      }
      for await (const piece of response.body) {
        clearTimeout(timer)
        timer = setTimeout(() => stalled.abort(), PATIENCE)
        received += piece.length
        if (received > size) throw new ListeningError('damaged')
        await target.writeFile(piece)
        onProgress(received)
      }
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof ListeningError || /** @type {any} */ (error)?.code === 'ENOSPC')
        throw error
      throw new ListeningError('unreachable', String(error))
    } finally {
      clearTimeout(timer)
      await target.close()
    }
    signal.throwIfAborted()
    if (received < size) throw new ListeningError('unreachable', 'It stopped halfway')
  }
  onProgress(size)
  if ((await hashOf(part)) !== sha256) {
    await rm(part, { force: true })
    throw new ListeningError('damaged')
  }
  await rename(part, path)
}

/** Which files a folder should have. It's written last, so a folder with it is complete. */
const LIST = 'complete.json'
const listOf = (/** @type {Item[]} */ items) =>
  JSON.stringify(items.map(({ name, sha256 }) => [name, sha256]))

/** @param {string} folder @param {Item[]} items */
export async function isComplete(folder, items) {
  const list = await readFile(join(folder, LIST), 'utf8').catch(() => '')
  if (list !== listOf(items)) return false
  // Something else may have deleted one, such as a virus scanner.
  for (const { name, size, unpack: inside } of items) {
    if (inside) {
      for (const file of inside) if (!(await sizeOf(join(folder, file)))) return false
    } else if ((await sizeOf(join(folder, name))) !== size) return false
  }
  return true
}

/** @param {string} folder @param {Item[]} items @param {How} how */
export async function complete(folder, items, how) {
  if (await isComplete(folder, items)) return
  await mkdir(folder, { recursive: true })
  await rm(join(folder, LIST), { force: true })
  /** @type {Item[]} */
  const missing = []
  let there = 0
  for (const item of items) {
    const { name, size, sha256 } = item
    const path = join(folder, name)
    if ((await sizeOf(path)) === size && (await hashOf(path)) === sha256) there += size
    else missing.push(item)
  }
  let needed = 0
  for (const { name, size, unpack: inside } of missing) {
    needed += size * (inside ? 4 : 1) - (await sizeOf(join(folder, `${name}.part`)))
  }
  const { bavail, bsize } = await statfs(folder)
  if (bavail * bsize < needed + 50e6) throw new ListeningError('space')

  for (const item of missing) {
    const path = join(folder, item.name)
    await get(path, item, { ...how, onProgress: (received) => how.onProgress(there + received) })
    there += item.size
    if (!item.unpack) continue
    const files = unpack(await readFile(path))
    for (const name of item.unpack) {
      const file = files.get(name)
      if (!file) throw new ListeningError('damaged', name)
      await writeFile(join(folder, name), file)
    }
    await rm(path)
  }
  await writeFile(join(folder, LIST), listOf(items))
}

/** Deletes what other versions of Dogear left. @param {string} root @param {string[]} known */
export async function tidy(root, known) {
  for (const name of await readdir(root).catch(() => [])) {
    if (!known.includes(name)) await rm(join(root, name), { recursive: true, force: true })
  }
}
