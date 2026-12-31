// Getting yt-dlp, the free program that knows how to download from YouTube. It isn't part of
// Dogear, because it is big and has to be newer than Dogear whenever YouTube changes. Its makers
// sign the list of hashes of each release, and only a file that is on such a list ever runs.
import { createHash, createPublicKey, verify } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, mkdir, open, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const RELEASES = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/'
/** Without anything arriving for this long, a download has failed. */
const PATIENCE = 60_000
const FRESH = 24 * 60 * 60_000
/** Several times what it is now, so that something is wrong if it's more. */
const MOST = 120e6

// yt-dlp's signing key, from https://github.com/yt-dlp/yt-dlp/blob/master/public.key
// Its fingerprint is AC0C BBE6 848D 6A87 3464 AF4E 57CF 6593 3B5A 7581.
const KEY = createPublicKey({
  format: 'jwk',
  key: {
    kty: 'RSA',
    e: 'AQAB',
    n:
      '9Kxfc4xjwLdLYZbeQtXm83HAFV-zW9b_nqkI5PlhGXUxE1QoN1gDOZ4AK5R3Zv32as1IDvqQGKwetBinoO331A3_' +
      'ktFxShGXXkS2HgGqqioUom1WpQ47zgTs7bt1utOxyxE0AKgO8Ez7iLdlqpqS-tDSHMq9uy8apoHTd5jb2doizvmz' +
      '9Jykfwvj4BPR-MrcsA2tdszMej5mQp1Tjjrul2RBZnVMcXUPXxQ6nfS3ASmNiwznEmKNbGmNGFomVh7c1aGbtZDs' +
      '450uRY6v8gRySyJgx-6TcR5u7Pz52rq6ZkBbQxa7pLftpYQ56SlJhq_yP9yB6h_1_vZz6EuLoqkOR6W5QfASvuFn' +
      '6WohIO-S577jj32SDymMl2v9AO0KIzMIDqw_PKM0_lQpCpJCfoo12e4BzY5nAWlHSiu3wyBDmCOty8nOkFpBkE4o' +
      'BX30lF1hwwjvWlzYT93o6hVoBjLQlLK25HCZFrlmO6uQEcv9OR20jNyuA1PXqrZ8ZoldVkPJ17iPSYCUEb4eT05J' +
      '8uS7cas3Jqr1jvU4xwW67NeATxDvX3F8Si_whQW81w0r7wIAK3aqpTKJ3EP8onE5Xy-qsyfBChYqlteEDE3QJ-kr' +
      'rmU6HVwk4iJ8KE-1o47hTyinb3x9Rj-G56nc058y8QkgyBLX8nz7CF_vRiOyZJP82Y0',
  },
})

/** @typedef {(url: string, init?: RequestInit) => Promise<Response>} Fetch */
/** @typedef {{ folder: string, fetch: Fetch, signal: AbortSignal, onProgress: (received: number, total: number) => void }} How */

export class DamagedError extends Error {}

/** @type {Partial<Record<NodeJS.Platform, string>>} */
const FILES = { win32: 'yt-dlp.exe', linux: 'yt-dlp_linux' }

export const canHaveTool = () => process.platform in FILES
const fileName = () => FILES[process.platform] ?? ''
/** @param {string} folder */
export const toolIn = (folder) => join(folder, fileName())

/**
 * Whether an OpenPGP signature is yt-dlp's own for this data. Reads only the one kind of
 * signature that their releases have: version 4, RSA, over a file.
 * @param {Uint8Array} data @param {Buffer} signature
 */
export function isSigned(data, signature, key = KEY) {
  try {
    // The packet's header: a signature, with a length of two bytes.
    if (signature[0] !== 0x89 || signature.readUInt16BE(1) !== signature.length - 3) return false
    const body = signature.subarray(3)
    const [version, type, algorithm, hash] = body
    const name = hash === 8 ? 'sha256' : hash === 10 ? 'sha512' : ''
    if (version !== 4 || type !== 0 || algorithm !== 1 || !name) return false
    const signedPart = body.subarray(0, 6 + body.readUInt16BE(4))
    const rest = body.subarray(signedPart.length)
    // After the part that isn't signed come two bytes of the hash, and a number with its length.
    const number = rest.subarray(2 + rest.readUInt16BE(0) + 2)
    const bits = number.readUInt16BE(0)
    const value = number.subarray(2)
    if (value.length !== Math.ceil(bits / 8)) return false
    const size = (key.asymmetricKeyDetails?.modulusLength ?? 0) / 8
    const whole = Buffer.concat([Buffer.alloc(Math.max(0, size - value.length)), value])
    const end = Buffer.from([4, 0xff, 0, 0, 0, 0])
    end.writeUInt32BE(signedPart.length, 2)
    return verify(name, Buffer.concat([data, signedPart, end]), key, whole)
  } catch {
    return false
  }
}

/** The hash that a list of hashes has for a file. @param {string} sums @param {string} file */
export function hashIn(sums, file) {
  for (const line of sums.split('\n')) {
    const [hash = '', name] = line.trim().split(/\s+/)
    if (name === file && /^[0-9a-f]{64}$/.test(hash)) return hash
  }
  return null
}

/** @param {string} path */
async function hashOf(path) {
  const hash = createHash('sha256')
  for await (const part of createReadStream(path)) hash.update(part)
  return hash.digest('hex')
}

/** The signed hash that is kept beside the program. Null when either is missing or damaged. */
async function keptHash(/** @type {string} */ folder) {
  try {
    const sums = await readFile(join(folder, 'SHA2-256SUMS'))
    const signature = await readFile(join(folder, 'SHA2-256SUMS.sig'))
    return isSigned(sums, signature) ? hashIn(sums.toString(), fileName()) : null
  } catch {
    return null
  }
}

/** Whether the program is there, and exactly what its makers released. @param {string} folder */
export async function hasTool(folder) {
  const hash = await keptHash(folder)
  return hash !== null && (await hashOf(toolIn(folder)).catch(() => '')) === hash
}

/** @param {string} file @param {How} how */
async function get(file, { fetch, signal }) {
  const response = await fetch(RELEASES + file, {
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(PATIENCE)]),
  })
  if (!response.ok) throw new Error(`Answered ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

/** @param {string} path @param {string} expected @param {How} how */
async function getProgram(path, expected, { fetch, signal, onProgress }) {
  const stalled = new AbortController()
  let timer = setTimeout(() => stalled.abort(), PATIENCE)
  const target = await open(path, 'w')
  try {
    const response = await fetch(RELEASES + fileName(), {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.any([signal, stalled.signal]),
    })
    if (!response.ok || !response.body) throw new Error(`Answered ${response.status}`)
    const total = Number(response.headers.get('content-length')) || 0
    const hash = createHash('sha256')
    let received = 0
    let shown = 0
    for await (const piece of response.body) {
      clearTimeout(timer)
      timer = setTimeout(() => stalled.abort(), PATIENCE)
      received += piece.length
      if (received > MOST) throw new DamagedError()
      hash.update(piece)
      await target.writeFile(piece)
      if (received - shown < 200_000 && received !== total) continue
      shown = received
      onProgress(received, total)
    }
    signal.throwIfAborted()
    if (hash.digest('hex') !== expected) throw new DamagedError()
  } finally {
    clearTimeout(timer)
    await target.close()
  }
}

/**
 * Makes sure the program is there, and looks for a newer one once a day. When that can't be
 * reached, the one that is there will do.
 * @param {How} how
 */
export async function getTool(how) {
  const { folder, signal } = how
  const sumsPath = join(folder, 'SHA2-256SUMS')
  const had = await hasTool(folder)
  if (had && Date.now() - (await stat(sumsPath)).mtimeMs < FRESH) return
  try {
    await fetchTool(how, had)
  } catch (error) {
    if (!had || signal.aborted) throw error
  }
}

/** @param {How} how @param {boolean} had */
async function fetchTool(how, had) {
  const { folder } = how
  await mkdir(folder, { recursive: true })
  const part = `${toolIn(folder)}.part`
  // A release can come out between the list and the program, so a mismatch gets another try.
  for (let last = false; ; last = true) {
    try {
      const sums = await get('SHA2-256SUMS', how)
      const signature = await get('SHA2-256SUMS.sig', how)
      const expected = isSigned(sums, signature) ? hashIn(sums.toString(), fileName()) : null
      if (!expected) throw new DamagedError()
      if (!had || expected !== (await keptHash(folder))) {
        await getProgram(part, expected, how)
        await chmod(part, 0o755)
        await rename(part, toolIn(folder))
      }
      await writeFile(join(folder, 'SHA2-256SUMS'), sums)
      await writeFile(join(folder, 'SHA2-256SUMS.sig'), signature)
      await utimes(join(folder, 'SHA2-256SUMS'), new Date(), new Date())
      return
    } catch (error) {
      await rm(part, { force: true })
      if (last || !(error instanceof DamagedError)) throw error
    }
  }
}
