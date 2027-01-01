// Dictionaries people download inside the app: getting them, keeping them, and reading them.
import type { Table } from 'dexie'
import { useSyncExternalStore } from 'react'
import { db, type StoredDictionary } from './db'
import {
  blockFor,
  type Catalog,
  type CatalogEntry,
  FORMAT,
  openDictionary,
  type StoredItem,
  unpackBlock,
} from './lib/dictfile'
import type { Entry } from './lib/dictionary'
import { language } from './lib/languages'
import { lookUpOffline } from './lib/offline'
import { dictionaryKey } from './lib/text'
import { createStore, getSettings } from './store'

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

/** How long to wait before asking again, in milliseconds. */
const PAUSES = [1000, 4000]

/**
 * Gets a recording from the site that keeps it. Its exact size isn't known beforehand, since
 * such a site may make its files again. Servers there are often busy, so it asks a few times.
 */
export async function fetchSound(
  url: string,
  signal: AbortSignal,
  onProgress: (received: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal })
      const size = Number(response.headers.get('Content-Length'))
      const isSound = !/^text\//.test(response.headers.get('Content-Type') ?? '')
      if (!response.ok || !response.body || !isSound || !(size > 0)) throw unreachable('recording')
      return await receive(response, size, onProgress)
    } catch (error) {
      const pause = PAUSES[attempt]
      if (signal.aborted || pause === undefined) throw error
      await new Promise((resolve) => setTimeout(resolve, pause))
      signal.throwIfAborted()
      onProgress(0)
    }
  }
}

/** Downloads a dictionary and puts it in place of an older one. False when it was cancelled. */
export function downloadDictionary(lang: string): Promise<boolean> {
  return download(lang, async (signal, show) => {
    const { dictionaries } = await getCatalog(signal)
    const offer = dictionaries.find((d) => d.lang === lang)
    if (!offer) throw new Error(`There is no ${language(lang).name} dictionary yet.`)
    await keep(lang, db.dictionaries, offer, await fetchOffer(offer, signal, show))
  })
}

/** Stores a file in blocks under `id`, and what is known about it in `table`. */
export async function keep(
  id: string,
  table: Table<StoredDictionary, string>,
  { lang, file, size, words }: CatalogEntry,
  data: Uint8Array,
) {
  const { header, blocks } = openDictionary(data)
  const firstKeys = header.blocks.map(([key]) => key)
  await db.transaction('rw', table, db.dictionaryBlocks, async () => {
    await db.dictionaryBlocks.where('lang').equals(id).delete()
    await db.dictionaryBlocks.bulkAdd(blocks.map((data, n) => ({ lang: id, n, data })))
    await table.put({ lang, file, size, words, firstKeys })
  })
}

export function cancelDownload(id: string) {
  running.get(id)?.abort()
}

export async function removeDictionary(lang: string) {
  await letGo(lang, db.dictionaries, lang)
}

export async function letGo(id: string, table: Table<StoredDictionary, string>, lang: string) {
  await db.transaction('rw', table, db.dictionaryBlocks, async () => {
    await table.delete(lang)
    await db.dictionaryBlocks.where('lang').equals(id).delete()
  })
}

/** Blocks that were just used, unpacked. One lookup tends to need the same few again. */
const unpacked = new Map<string, Map<string, unknown[]>>()
const KEEP = 12

/** Reads what a stored file has under a key. */
export function readerOf<Item = StoredItem>(id: string, { file, firstKeys }: StoredDictionary) {
  return async (key: string): Promise<Item[] | undefined> => {
    const n = blockFor(key, firstKeys)
    if (n < 0) return undefined
    const name = `${file}/${n}`
    let block = unpacked.get(name)
    if (!block) {
      const stored = await db.dictionaryBlocks.get([id, n])
      if (!stored) return undefined
      block = unpackBlock<unknown>(stored.data)
    }
    unpacked.delete(name)
    unpacked.set(name, block)
    for (const oldest of unpacked.keys()) {
      if (unpacked.size <= KEEP) break
      unpacked.delete(oldest)
    }
    return block.get(key) as Item[] | undefined
  }
}

/** A dictionary on this device, downloaded or from the person's own files. */
export interface OnDevice {
  id: string
  /** Empty for the downloaded one. */
  name: string
  stored: StoredDictionary
  unclassed: boolean
}

/** Every dictionary there is for a language, the one to show first at the front. */
export async function inOrder(lang: string): Promise<OnDevice[]> {
  const [own, downloaded] = await Promise.all([
    db.ownDictionaries.where('lang').equals(lang).sortBy('addedAt'),
    db.dictionaries.get(lang),
  ])
  const all: OnDevice[] = own.map((d) => ({
    id: d.id,
    name: d.name,
    stored: d,
    unclassed: d.unclassed,
  }))
  if (downloaded) all.push({ id: lang, name: '', stored: downloaded, unclassed: false })
  const order = getSettings().dictionaryOrder
  // Whoever adds a dictionary wants to see it, so a new one goes before those with a place.
  const place = ({ id, name }: OnDevice) =>
    name || order.includes(id) ? order.indexOf(id) : order.length
  return all.sort((a, b) => place(a) - place(b))
}

export interface Found {
  id: string
  name: string
  entries: Entry[]
}

/** Looks a word up in every dictionary on this device. Leaves out those that don't have it. */
export async function lookUpOnDevice(text: string, after: string, lang: string): Promise<Found[]> {
  const dictionaries = await inOrder(lang)
  const look = ({ id, stored, unclassed }: OnDevice, text: string, after = '') =>
    lookUpOffline(text, after, lang, readerOf(id, stored), unclassed)
  const found = await Promise.all(
    dictionaries.map(async (d) => ({ ...d, entries: await look(d, text, after) })),
  )
  // Many dictionaries only list "go". Another one may know that "went" is a form of it.
  const key = dictionaryKey(text, lang)
  const bases = new Set(found.flatMap((d) => d.entries.map((entry) => entry.word)))
  for (const base of bases) if (dictionaryKey(base, lang) === key) bases.delete(base)
  if (!language(lang).unspaced && bases.size > 0) {
    for (const d of found) {
      if (d.entries.length > 0) continue
      for (const base of [...bases].slice(0, 2)) d.entries.push(...(await look(d, base)))
    }
  }
  return found
    .filter((d) => d.entries.length > 0)
    .map(({ id, name, entries }) => ({ id, name, entries }))
}

export const megabytes = (bytes: number) =>
  `${(bytes / 1e6).toLocaleString(undefined, { maximumFractionDigits: bytes < 1e7 ? 1 : 0 })} MB`
