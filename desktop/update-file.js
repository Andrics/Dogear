// Finding a newer version among Dogear's releases, and making sure it arrives whole. Each release
// has an update.json, written by updates/describe.ts, that says how to recognize its files.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

export const RELEASES = 'https://github.com/Andrics/Dogear/releases/'

/** Without anything arriving for this long, a download has failed. */
const PATIENCE = 60_000

/** @typedef {{ version: string, changelog: unknown, file: string, size: number, sha256: string }} Offer */
/** @typedef {(url: string, init?: RequestInit) => Promise<Response>} Fetch */

export class DamagedError extends Error {}

/** @param {string} version @param {string} than */
export function isNewer(version, than) {
  const [a, b] = [version, than].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) {
    const difference = (a?.[i] ?? 0) - (b?.[i] ?? 0)
    if (difference) return difference > 0
  }
  return false
}

/**
 * The Windows installer that an update.json describes. Fails when anything about it is odd.
 * @param {any} described
 * @returns {Offer}
 */
export function readOffer(described) {
  // The page checks what the changelog says before it shows it.
  const { version, changelog, windows } = described
  const { file, size, sha256 } = windows
  const sound =
    /^\d+\.\d+\.\d+$/.test(version) &&
    /^\w[\w.-]*\.exe$/.test(file) &&
    Number.isSafeInteger(size) &&
    size > 0 &&
    /^[0-9a-f]{64}$/.test(sha256)
  if (!sound) throw new Error('This update.json makes no sense')
  return { version, changelog, file, size, sha256 }
}

/** The latest version, or null when this one is. @param {string} current @param {Fetch} fetch */
export async function findUpdate(current, fetch) {
  const response = await fetch(`${RELEASES}latest/download/update.json`, {
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`Answered ${response.status}`)
  const offer = readOffer(await response.json())
  return isNewer(offer.version, current) ? offer : null
}

/** @param {string} path @param {Offer} offer */
export async function isIntact(path, offer) {
  const hash = createHash('sha256')
  try {
    for await (const part of createReadStream(path)) hash.update(part)
  } catch {
    return false
  }
  return hash.digest('hex') === offer.sha256
}

/** @param {Offer} offer */
const nameFor = (offer) => `Dogear-Setup-${offer.version}.exe`

/** Deletes everything in the folder but the installers of newer versions. @param {string} folder @param {string} current */
export async function tidy(folder, current) {
  for (const name of await readdir(folder).catch(() => [])) {
    const version = /^Dogear-Setup-(\d+\.\d+\.\d+)\.exe$/.exec(name)?.[1]
    if (version && isNewer(version, current)) continue
    // Right after an update, the installer may still be closing. Windows won't delete it until then.
    // The retries that rm itself offers weren't enough on Windows.
    for (let tries = 60; ; tries--) {
      try {
        await rm(join(folder, name), { recursive: true, force: true })
        break
      } catch (error) {
        if (tries === 0) throw error
        await wait(1000)
      }
    }
  }
}

/**
 * Downloads an installer and gives its path, once it is known to be the released one.
 * @param {Offer} offer
 * @param {string} folder
 * @param {{ fetch: Fetch, signal: AbortSignal, onProgress: (received: number) => void }} how
 */
export async function download(offer, folder, { fetch, signal, onProgress }) {
  const path = join(folder, nameFor(offer))
  if (await isIntact(path, offer)) return path
  await rm(folder, { recursive: true, force: true })
  await mkdir(folder, { recursive: true })

  const stalled = new AbortController()
  let timer = setTimeout(() => stalled.abort(), PATIENCE)
  const part = `${path}.part`
  const target = await open(part, 'w')
  try {
    const response = await fetch(`${RELEASES}download/v${offer.version}/${offer.file}`, {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.any([signal, stalled.signal]),
    })
    if (!response.ok || !response.body) throw new Error(`Answered ${response.status}`)
    const hash = createHash('sha256')
    let received = 0
    let shown = 0
    for await (const piece of response.body) {
      clearTimeout(timer)
      timer = setTimeout(() => stalled.abort(), PATIENCE)
      received += piece.length
      if (received > offer.size) throw new DamagedError()
      hash.update(piece)
      await target.writeFile(piece)
      // Small pieces arrive by the thousand, and drawing each one would slow the download down.
      if (received < offer.size && received - shown < offer.size / 200) continue
      shown = received
      onProgress(received)
    }
    signal.throwIfAborted()
    if (hash.digest('hex') !== offer.sha256) throw new DamagedError()
    await target.close()
    await rename(part, path)
    return path
  } catch (error) {
    await target.close()
    await rm(part, { force: true })
    throw error
  } finally {
    clearTimeout(timer)
  }
}
