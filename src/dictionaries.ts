// Dictionaries people download inside the app: getting them, keeping them, and reading them.
import { useSyncExternalStore } from 'react'
import { db } from './db'
import { blockFor, type Catalog, FORMAT, openDictionary, unpackBlock } from './lib/dictfile'
import type { Entry } from './lib/dictionary'
import { language } from './lib/languages'
import { lookUpOffline } from './lib/offline'
import { createStore } from './store'

/**
 * Where the dictionaries are published. The address follows the name of the repository, so
 * both the new and the old name are tried.
 */
const PLACES = (
  import.meta.env.VITE_DICTIONARIES_URL ??
  'https://andrics.github.io/Dogear/ https://andrics.github.io/LanguageLearning/'
).split(' ')

export interface Download {
  received: number
  /** 0 until it is known. */
  total: number
  /** Everything has arrived and is being put away. */
  storing: boolean
}

const downloads = createStore<ReadonlyMap<string, Download>>(new Map())
const running = new Map<string, AbortController>()

export const useDownload = (lang: string) =>
  useSyncExternalStore(downloads.subscribe, () => downloads.get().get(lang))

function show(lang: string, download: Download | null) {
  const next = new Map(downloads.get())
  if (download) next.set(lang, download)
  else next.delete(lang)
  downloads.set(next)
}

const UNREACHABLE = "The dictionaries can't be reached right now."

/** What can be downloaded, and the address it is under. */
export async function getCatalog(signal?: AbortSignal): Promise<Catalog & { place: string }> {
  for (const place of PLACES) {
    const response = await fetch(`${place}catalog.json`, {
      cache: 'no-cache',
      ...(signal && { signal }),
    }).catch((error) => {
      if (signal?.aborted) throw error
      return null
    })
    if (!response?.ok) continue
    const catalog: Catalog = await response.json()
    if (catalog.format !== FORMAT) {
      throw new Error('The dictionaries need a newer version of Dogear.')
    }
    return { ...catalog, place }
  }
  throw new Error(
    navigator.onLine ? UNREACHABLE : "You're offline. Connect to the internet to download.",
  )
}

async function receive(
  response: Response,
  size: number,
  onProgress: (received: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const file = new Uint8Array(size)
  const reader = (response.body as ReadableStream<Uint8Array>).getReader()
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (received + value.length > size) throw new Error(DAMAGED)
    file.set(value, received)
    received += value.length
    onProgress(received)
  }
  if (received !== size) throw new Error(DAMAGED)
  return file
}

const DAMAGED = "The download didn't arrive in one piece. Try again."

async function sha256(file: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', file))
  return [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Downloads a dictionary and puts it in place of an older one. False when it was cancelled. */
export async function downloadDictionary(lang: string): Promise<boolean> {
  if (running.has(lang)) return false
  const controller = new AbortController()
  const { signal } = controller
  running.set(lang, controller)
  show(lang, { received: 0, total: 0, storing: false })
  try {
    const { place, dictionaries } = await getCatalog(signal)
    const offer = dictionaries.find((d) => d.lang === lang)
    if (!offer) throw new Error(`There is no ${language(lang).name} dictionary yet.`)
    show(lang, { received: 0, total: offer.size, storing: false })

    const response = await fetch(place + offer.file, { signal })
    if (!response.ok || !response.body) throw new Error(UNREACHABLE)
    let shown = 0
    const file = await receive(response, offer.size, (received) => {
      // Small pieces arrive by the thousand, and drawing each one would slow the download down.
      if (received < offer.size && received - shown < offer.size / 200) return
      shown = received
      show(lang, { received, total: offer.size, storing: false })
    })

    show(lang, { received: offer.size, total: offer.size, storing: true })
    if ((await sha256(file)) !== offer.sha256) throw new Error(DAMAGED)
    const { header, blocks } = openDictionary(file)
    signal.throwIfAborted()
    await db.transaction('rw', db.dictionaries, db.dictionaryBlocks, async () => {
      await db.dictionaryBlocks.where('lang').equals(lang).delete()
      await db.dictionaryBlocks.bulkAdd(blocks.map((data, n) => ({ lang, n, data })))
      await db.dictionaries.put({
        lang,
        file: offer.file,
        size: offer.size,
        words: offer.words,
        firstKeys: header.blocks.map(([key]) => key),
      })
    })
    return true
  } catch (error) {
    if (signal.aborted) return false
    if (error instanceof TypeError) {
      throw new Error('The connection was lost. Try again.', { cause: error })
    }
    if (/quota/i.test(`${(error as Error)?.name} ${(error as Error)?.message}`)) {
      throw new Error("There isn't enough free space on this device.", { cause: error })
    }
    throw error
  } finally {
    running.delete(lang)
    show(lang, null)
  }
}

export function cancelDownload(lang: string) {
  running.get(lang)?.abort()
}

export async function removeDictionary(lang: string) {
  await db.transaction('rw', db.dictionaries, db.dictionaryBlocks, async () => {
    await db.dictionaries.delete(lang)
    await db.dictionaryBlocks.where('lang').equals(lang).delete()
  })
}

/** Blocks that were just used, unpacked. One lookup tends to need the same few again. */
const unpacked = new Map<string, ReturnType<typeof unpackBlock>>()
const KEEP = 12

/** Looks a word up in the downloaded dictionary. Null when there is none for the language. */
export async function lookUpOnDevice(
  text: string,
  after: string,
  lang: string,
): Promise<Entry[] | null> {
  const dictionary = await db.dictionaries.get(lang)
  if (!dictionary) return null
  const read = async (key: string) => {
    const n = blockFor(key, dictionary.firstKeys)
    if (n < 0) return undefined
    const id = `${dictionary.file}/${n}`
    let block = unpacked.get(id)
    if (!block) {
      const stored = await db.dictionaryBlocks.get([lang, n])
      if (!stored) return undefined
      block = unpackBlock(stored.data)
    }
    unpacked.delete(id)
    unpacked.set(id, block)
    for (const oldest of unpacked.keys()) {
      if (unpacked.size <= KEEP) break
      unpacked.delete(oldest)
    }
    return block.get(key)
  }
  return lookUpOffline(text, after, lang, read)
}

export const megabytes = (bytes: number) =>
  `${(bytes / 1e6).toLocaleString(undefined, { maximumFractionDigits: bytes < 1e7 ? 1 : 0 })} MB`
