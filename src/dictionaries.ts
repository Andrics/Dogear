// Dictionaries people download inside the app: getting them, keeping them, and reading them.
import { useSyncExternalStore } from 'react'
import { db } from './db'
import { blockFor, type Catalog, FORMAT, openDictionary, unpackBlock } from './lib/dictfile'
import type { Entry } from './lib/dictionary'
import { language } from './lib/languages'
import { lookUpOffline } from './lib/offline'
import { createStore } from './store'

/** Where the dictionaries are published. The address follows the name of the repository. */
export const PLACE = import.meta.env.VITE_DICTIONARIES_URL ?? 'https://andrics.github.io/Dogear/'

export interface Download {
  received: number
  /** 0 until it is known. */
  total: number
  /** Everything has arrived and is being put away. */
  storing: boolean
}

const downloads = createStore<ReadonlyMap<string, Download>>(new Map())
const running = new Map<string, AbortController>()

export const useDownload = (id: string) =>
  useSyncExternalStore(downloads.subscribe, () => downloads.get().get(id))

function show(id: string, download: Download | null) {
  const next = new Map(downloads.get())
  if (download) next.set(id, download)
  else next.delete(id)
  downloads.set(next)
}

const unreachable = (what: string) => new Error(`The ${what} can't be reached right now.`)

/** Reads a published list of what can be downloaded. */
export async function fetchPublished<T>(
  file: string,
  what: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(PLACE + file, {
    cache: 'no-cache',
    ...(signal && { signal }),
  }).catch((error) => {
    if (signal?.aborted || navigator.onLine) throw error
    throw new Error("You're offline. Connect to the internet to download.")
  })
  if (!response.ok) throw unreachable(what)
  return response.json()
}

/** What can be downloaded, apart from stories. */
export async function getCatalog(signal?: AbortSignal): Promise<Catalog> {
  const catalog = await fetchPublished<Catalog>('catalog.json', 'dictionaries', signal)
  if (catalog.format !== FORMAT) {
    throw new Error('The dictionaries need a newer version of Dogear.')
  }
  return catalog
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

export type Show = (download: Download) => void

/**
 * Runs one download under a name, with its progress for everyone to see. False when it was
 * cancelled, or was already going on.
 */
export async function download(
  id: string,
  work: (signal: AbortSignal, show: Show) => Promise<void>,
): Promise<boolean> {
  if (running.has(id)) return false
  const controller = new AbortController()
  const { signal } = controller
  running.set(id, controller)
  show(id, { received: 0, total: 0, storing: false })
  try {
    await work(signal, (now) => show(id, now))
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
    running.delete(id)
    show(id, null)
  }
}

/** Gets a published file and makes sure that it arrived whole. */
export async function fetchOffer(
  offer: { file: string; size: number; sha256: string },
  signal: AbortSignal,
  show: Show,
  what = 'dictionaries',
): Promise<Uint8Array<ArrayBuffer>> {
  const total = offer.size
  show({ received: 0, total, storing: false })
  const response = await fetch(PLACE + offer.file, { signal })
  if (!response.ok || !response.body) throw unreachable(what)
  let shown = 0
  const file = await receive(response, total, (received) => {
    // Small pieces arrive by the thousand, and drawing each one would slow the download down.
    if (received < total && received - shown < total / 200) return
    shown = received
    show({ received, total, storing: false })
  })
  show({ received: total, total, storing: true })
  if ((await sha256(file)) !== offer.sha256) throw new Error(DAMAGED)
  signal.throwIfAborted()
  return file
}

/** Downloads a dictionary and puts it in place of an older one. False when it was cancelled. */
export function downloadDictionary(lang: string): Promise<boolean> {
  return download(lang, async (signal, show) => {
    const { dictionaries } = await getCatalog(signal)
    const offer = dictionaries.find((d) => d.lang === lang)
    if (!offer) throw new Error(`There is no ${language(lang).name} dictionary yet.`)
    const { header, blocks } = openDictionary(await fetchOffer(offer, signal, show))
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
  })
}

export function cancelDownload(id: string) {
  running.get(id)?.abort()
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
