import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import type { AppDatabase } from '../db'
import { type Cut, isCut, isNewerCut, mergeCuts } from '../lib/cuts'
import type { SyncResult } from './engine'
import type { Remote } from './remote'

// How the person joined and split words is kept apart from everything else that syncs, like the
// pictures: versions of Dogear from before this never touch the file, so they can't drop anything.

const FILE = '/corrections.json.gz'
const ATTEMPTS = 6

function parse(data: Uint8Array): Cut[] {
  let file: { version?: unknown; corrections?: unknown } | null = null
  try {
    file = JSON.parse(strFromU8(gunzipSync(data)))
  } catch {}
  if (typeof file?.version === 'number' && file.version > 1) {
    throw new Error('Your corrected words were synced by a newer version of Dogear. Update it.')
  }
  if (!Array.isArray(file?.corrections) || !file.corrections.every(isCut)) {
    throw new Error('The synced corrections of words are damaged, so none were changed here.')
  }
  return file.corrections
}

/** Brings corrections in step. */
export async function syncCuts(db: AppDatabase, remote: Remote): Promise<SyncResult> {
  let received = false
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const file = await remote.read(FILE)
    const theirs = file ? parse(file.data) : []
    if ((await mergeCuts(db, theirs)) > 0) received = true

    const ours = await db.cuts.toArray()
    const there = new Map(theirs.map((c) => [c.id, c]))
    // Everything of theirs is in ours by now, so only newer ones are worth writing.
    if (!ours.some((c) => isNewerCut(c, there.get(c.id)))) {
      return { received, version: file?.version ?? '' }
    }
    const data = gzipSync(strToU8(JSON.stringify({ version: 1, corrections: ours })))
    const version = await remote.replace(FILE, data, file?.version ?? null)
    if (version) return { received, version }
  }
  throw new Error('Another device is syncing right now. This one will try again later.')
}

export const cutsVersion = async (remote: Remote) => (await remote.version(FILE)) ?? ''
