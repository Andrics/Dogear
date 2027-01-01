import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import type { SyncResult } from './engine'
import type { Remote } from './remote'

// A list that syncs in a file of its own, apart from the state. Versions of Dogear from before
// the list existed never touch its file, so they can't drop anything from it.

export interface SyncedList<T> {
  file: string
  /** What the list is called in the file. */
  name: string
  valid: (item: never) => boolean
  key: (item: T) => string
  isNewer: (theirs: T, mine: T | undefined) => boolean
  /** Brings items into this device. Returns how many changed. */
  merge: (items: T[]) => Promise<number>
  all: () => Promise<T[]>
  tooNew: string
  damaged: string
}

const ATTEMPTS = 6

function parse<T>(list: SyncedList<T>, data: Uint8Array): T[] {
  let file: Record<string, unknown> | null = null
  try {
    file = JSON.parse(strFromU8(gunzipSync(data)))
  } catch {}
  if (typeof file?.version === 'number' && file.version > 1) throw new Error(list.tooNew)
  const items = file?.[list.name]
  if (!Array.isArray(items) || !items.every((i) => list.valid(i as never))) {
    throw new Error(list.damaged)
  }
  return items
}

export async function syncList<T>(list: SyncedList<T>, remote: Remote): Promise<SyncResult> {
  let received = false
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const file = await remote.read(list.file)
    const theirs = file ? parse(list, file.data) : []
    if (theirs.length > 0 && (await list.merge(theirs)) > 0) received = true

    const ours = await list.all()
    const there = new Map(theirs.map((item) => [list.key(item), item]))
    // Everything of theirs is in ours by now, so only newer ones are worth writing.
    if (!ours.some((item) => list.isNewer(item, there.get(list.key(item))))) {
      return { received, version: file?.version ?? '' }
    }
    const data = gzipSync(strToU8(JSON.stringify({ version: 1, [list.name]: ours })))
    const version = await remote.replace(list.file, data, file?.version ?? null)
    if (version) return { received, version }
  }
  throw new Error('Another device is syncing right now. This one will try again later.')
}
