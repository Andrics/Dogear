// The dictionaries people add from their own files: adding, ordering and removing them.
import { db, type OwnStored } from './db'
import { download, inOrder } from './dictionaries'
import type { Order, Report } from './importer.worker'
import type { OwnDictionary } from './lib/readers'
import { getSettings, updateSettings } from './store'

/** The id under which its progress is shown. */
export const IMPORT = 'own-dictionary'

/** Many put the day they were made in their name, which is no reason to keep the older one. */
const undated = (name: string) => name.replace(/\s*[[(]?\d{4}([-.]?\d{2}){1,2}[\])]?$/, '')

async function store(made: OwnDictionary): Promise<OwnStored> {
  const { name, lang, words, size, firstKeys, unclassed, blocks } = made
  return db.transaction('rw', db.ownDictionaries, db.dictionaryBlocks, async () => {
    // A newer copy takes the place of the older one, also in the order.
    const older = await db.ownDictionaries
      .where('lang')
      .equals(lang)
      .filter((d) => undated(d.name) === undated(name))
      .first()
    const id = older?.id ?? `own:${crypto.randomUUID()}`
    const now = Date.now()
    const stored = { id, name, lang, words, size, firstKeys, unclassed, file: `${id}/${now}` }
    const record: OwnStored = { ...stored, addedAt: older?.addedAt ?? now }
    await db.dictionaryBlocks.where('lang').equals(id).delete()
    await db.dictionaryBlocks.bulkAdd(blocks.map((data, n) => ({ lang: id, n, data })))
    await db.ownDictionaries.put(record)
    return record
  })
}

/** Adds every dictionary in the files. Empty when it was cancelled before the first was in. */
export async function importDictionaries(files: File[], lang: string): Promise<OwnStored[]> {
  const added: OwnStored[] = []
  const total = files.reduce((n, file) => n + file.size, 0)
  await download(IMPORT, async (signal, show) => {
    show({ received: 0, total, storing: false })
    const worker = new Worker(new URL('./importer.worker.ts', import.meta.url), { type: 'module' })
    try {
      await new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason))
        worker.onerror = () =>
          reject(
            new Error('This dictionary could not be opened. It may be too big for this device.'),
          )
        let storing = Promise.resolve()
        worker.onmessage = ({ data }: MessageEvent<Report>) => {
          if ('done' in data) show({ received: data.done * total, total, storing: false })
          else if ('error' in data) {
            // What was read before it is still worth keeping.
            storing.then(() => reject(new Error(data.error)), reject)
          } else if ('finished' in data) storing.then(resolve, reject)
          else {
            storing = storing.then(async () => {
              if (signal.aborted) return
              added.push(await store(data.made))
            })
            storing.catch(reject)
          }
        }
        worker.postMessage({ files, lang } satisfies Order)
      })
    } finally {
      worker.terminate()
    }
  })
  return added
}

export async function removeOwnDictionary(id: string) {
  await db.transaction('rw', db.ownDictionaries, db.dictionaryBlocks, async () => {
    await db.ownDictionaries.delete(id)
    await db.dictionaryBlocks.where('lang').equals(id).delete()
  })
}

/** Puts a dictionary one place higher among those of its language. */
export async function moveUp(id: string, lang: string) {
  const ids = (await inOrder(lang)).map((d) => d.id)
  const at = ids.indexOf(id)
  if (at < 1) return
  ids.splice(at - 1, 2, id, ids[at - 1] as string)
  const others = getSettings().dictionaryOrder.filter((other) => !ids.includes(other))
  await updateSettings({ dictionaryOrder: [...others, ...ids] })
}
