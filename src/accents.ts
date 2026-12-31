// The Japanese pitch accents people can download: getting them, keeping them and finding a word.
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import { download, fetchOffer, getCatalog, keep, letGo, readerOf } from './dictionaries'
import { type Accent, accentsOf, type StoredAccent } from './lib/accents'

const LANG = 'ja'

/** The id of the download, and of its blocks between those of the dictionaries. */
export const ACCENTS = `${LANG}-accents`

/** What is on this device: undefined while finding out, null for nothing. */
export const useStoredAccents = () =>
  useLiveQuery(async () => (await db.accents.get(LANG)) ?? null, [])

export async function offeredAccents(signal?: AbortSignal) {
  const { accents } = await getCatalog(signal)
  return accents?.find((a) => a.lang === LANG)
}

/** Downloads the accents. False when it was cancelled. */
export function downloadAccents(): Promise<boolean> {
  return download(ACCENTS, async (signal, show) => {
    const offer = await offeredAccents(signal)
    if (!offer) throw new Error("The pitch accents can't be downloaded right now.")
    await keep(ACCENTS, db.accents, offer, await fetchOffer(offer, signal, show, 'pitch accents'))
  })
}

export const removeAccents = () => letGo(ACCENTS, db.accents, LANG)

/** How a word is said, for each of its readings. Empty until it's known. */
export function useAccents(word: string, reading: string | undefined): Accent[] {
  const found = useLiveQuery(async () => {
    const stored = await db.accents.get(LANG)
    if (!stored) return []
    return accentsOf({ word, ...(reading && { reading }) }, readerOf<StoredAccent>(ACCENTS, stored))
  }, [word, reading])
  return found ?? []
}
