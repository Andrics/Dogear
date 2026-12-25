import Dexie from 'dexie'
import { useSyncExternalStore } from 'react'
import { db } from '../db'
import { createStore, getSettings, loadVocabulary } from '../store'
import { authorizeUrl, createVerifier, DropboxRemote, redeemCode } from './dropbox'
import { cleanUp, remoteVersion, syncOnce } from './engine'
import { DisconnectedError } from './remote'

/**
 * Identifies Dogear to Dropbox. It isn't a secret: every app without a server shows it.
 * Set it to nothing to build without sync.
 */
export const APP_KEY: string = import.meta.env.VITE_DROPBOX_APP_KEY ?? 'sainoayt945ca4y'

const SECOND = 1000
const MINUTE = 60 * SECOND
/** How long to wait after a change, so that a page of taps is one upload. */
const SETTLE = 15 * SECOND
const CHECK_EVERY = 5 * MINUTE
const CLEAN_EVERY = 7 * 24 * 60 * MINUTE

export interface SyncStatus {
  connected: boolean
  busy: boolean
  /** When this device last matched the synced copy. */
  syncedAt: number
  error: string
}

const status = createStore<SyncStatus>({ connected: false, busy: false, syncedAt: 0, error: '' })
export const useSyncStatus = () => useSyncExternalStore(status.subscribe, status.get)
const update = (change: Partial<SyncStatus>) => status.set({ ...status.get(), ...change })

let remote: DropboxRemote | null = null
/** Changes made here that haven't been sent. A fresh start can't know, so it assumes some. */
let unsent = true
let knownVersion = ''
let timer: ReturnType<typeof setTimeout> | undefined

const read = async <T>(key: string) => (await db.meta.get(key))?.value as T | undefined

async function run() {
  if (!remote || status.get().busy) return
  const connection = remote
  update({ busy: true, error: '' })
  try {
    if (unsent || (await remoteVersion(connection)) !== knownVersion) {
      unsent = false
      const result = await syncOnce(db, connection)
      knownVersion = result.version
      if (result.received) await loadVocabulary(getSettings().lang)
      const cleaned = (await read<number>('syncCleanedAt')) ?? 0
      if (Date.now() - cleaned > CLEAN_EVERY) {
        await cleanUp(connection)
        await db.meta.put({ key: 'syncCleanedAt', value: Date.now() })
      }
    }
    if (connection === remote) update({ syncedAt: Date.now() })
    await db.meta.put({ key: 'syncedAt', value: Date.now() })
  } catch (error) {
    unsent = true
    if (connection !== remote) return
    if (error instanceof DisconnectedError) await forget()
    // Being offline is normal, and the last sync time already tells the story.
    if (navigator.onLine || error instanceof DisconnectedError) {
      const known = error instanceof Error && !(error instanceof TypeError)
      update({ error: known ? error.message : "Dropbox can't be reached right now." })
    }
  } finally {
    update({ busy: false })
  }
}

/** Two open tabs take turns. */
export async function syncNow() {
  clearTimeout(timer)
  if (!navigator.locks) return run()
  await navigator.locks.request('dogear-sync', run)
}

async function forget() {
  remote = null
  knownVersion = ''
  await db.meta.delete('dropbox')
  update({ connected: false })
}

/** The address where the person allows access. The secret is kept until the code comes back. */
export async function connectUrl(): Promise<string> {
  let verifier = await read<string>('dropboxVerifier')
  if (!verifier) {
    verifier = createVerifier()
    await db.meta.put({ key: 'dropboxVerifier', value: verifier })
  }
  return authorizeUrl(APP_KEY, verifier)
}

export async function connect(code: string) {
  const token = await redeemCode(APP_KEY, (await read<string>('dropboxVerifier')) ?? '', code)
  await db.meta.put({ key: 'dropbox', value: token })
  await db.meta.delete('dropboxVerifier')
  remote = new DropboxRemote(APP_KEY, token)
  unsent = true
  update({ connected: true, error: '' })
  await syncNow()
}

export async function disconnect() {
  const connection = remote
  await forget()
  update({ error: '', syncedAt: 0 })
  // Forgetting the token is what counts here. Telling Dropbox is a courtesy.
  await connection?.revoke().catch(() => {})
}

const WATCHED = /\/(lessons|terms|sentences|activity|tombstones)\//

export async function startSync() {
  if (!APP_KEY) return
  Dexie.on('storagemutated', (parts: Record<string, unknown>) => {
    if (!remote || !Object.keys(parts).some((part) => WATCHED.test(part))) return
    unsent = true
    clearTimeout(timer)
    timer = setTimeout(syncNow, SETTLE)
  })
  document.addEventListener('visibilitychange', () => {
    // Leaving is the last chance to send, and coming back the first to receive.
    if (!document.hidden || unsent) void syncNow()
  })
  window.addEventListener('online', () => void syncNow())
  setInterval(() => !document.hidden && void syncNow(), CHECK_EVERY)

  const token = await read<string>('dropbox')
  if (!token) return
  remote = new DropboxRemote(APP_KEY, token)
  update({ connected: true, syncedAt: (await read<number>('syncedAt')) ?? 0 })
  await syncNow()
}
