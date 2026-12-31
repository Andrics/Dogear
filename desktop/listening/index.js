// Making subtitles from what is said, for the Windows app. The page reads the sound of a recording
// and decides what to listen to. It can name a model, but not where that comes from.
// Problems are answered with one word.
import { readFileSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { totalmem } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, ipcMain, net, powerSaveBlocker, utilityProcess } from 'electron'
import { complete, isComplete, ListeningError, tidy } from './files.js'

/** @typedef {import('./files.js').Item} Item */
/** @type {{ engines: Record<string, { name: string, library: string, files: Item[] }>, voice: Item, models: Record<string, { name: string, kind: string, files: Item[] }> }} */
const parts = JSON.parse(
  readFileSync(new URL('../../src/listening/data/models.json', import.meta.url), 'utf8'),
)
const engine = parts.engines[`${process.platform}-${process.arch}`]
const root = () => join(app.getPath('userData'), 'listening')
const engineFolder = () => join(root(), engine?.name ?? '')
/** Finding speech comes with the engine, since every model needs it. */
const engineFiles = () => [...(engine?.files ?? []), parts.voice]

/** @param {unknown} id */
function modelFor(id) {
  const model = typeof id === 'string' && Object.hasOwn(parts.models, id) ? parts.models[id] : null
  if (!model) throw new ListeningError('failed', 'No such model')
  return { ...model, folder: join(root(), model.name) }
}
const sum = (/** @type {Item[]} */ files) => files.reduce((n, { size }) => n + size, 0)

/** @type {{ ask: (action: string, what: unknown) => Promise<any>, stop: () => void } | null} */
let listener = null

function startListener() {
  const child = utilityProcess.fork(fileURLToPath(new URL('worker.js', import.meta.url)), [], {
    serviceName: 'Dogear subtitles',
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  const awake = powerSaveBlocker.start('prevent-app-suspension')
  /** @type {Map<number, { resolve: (answer: any) => void, reject: (error: Error) => void }>} */
  const waiting = new Map()
  let last = 0
  let log = ''
  let gone = false
  child.stderr?.on('data', (text) => {
    log = (log + text).slice(-2000)
  })
  child.on('message', ({ id, answer, error }) => {
    const { resolve, reject } = waiting.get(id) ?? {}
    waiting.delete(id)
    if (error) reject?.(new ListeningError('failed', error))
    else resolve?.(answer)
  })
  child.once('exit', () => {
    gone = true
    powerSaveBlocker.stop(awake)
    if (listener === mine) listener = null
    // It never ends by itself, and running out of memory is nearly the only thing that ends it.
    for (const { reject } of waiting.values()) reject(new ListeningError('memory', log))
    waiting.clear()
  })
  const mine = {
    ask: (/** @type {string} */ action, /** @type {unknown} */ what) =>
      new Promise((resolve, reject) => {
        if (gone) return reject(new ListeningError('failed', 'Not listening'))
        waiting.set(++last, { resolve, reject })
        child.postMessage({ id: last, action, what })
      }),
    stop: () => void child.kill(),
  }
  return mine
}

/** @type {AbortController | null} */
let downloading = null

/** @type {Record<string, (what: any, tell: (progress: object) => void) => Promise<object | undefined>>} */
const actions = {
  async info() {
    /** @type {string[]} */
    const models = []
    const ready = await isComplete(engineFolder(), engineFiles())
    for (const [id, model] of Object.entries(parts.models)) {
      if (await isComplete(join(root(), model.name), model.files)) models.push(id)
    }
    return { ready, models, memory: totalmem() }
  },

  async download(what, tell) {
    const { files, folder } = modelFor(what?.model)
    if (downloading) throw new ListeningError('failed', 'Something else is still coming in')
    const controller = new AbortController()
    downloading = controller
    const first = sum(engineFiles())
    const total = first + sum(files)
    let shown = 0
    const how = (/** @type {number} */ before) => ({
      fetch: (/** @type {string} */ url, /** @type {RequestInit | undefined} */ init) =>
        net.fetch(url, init),
      signal: controller.signal,
      onProgress(/** @type {number} */ received) {
        const now = before + received
        if (now - shown < total / 500 && now !== total) return
        shown = now
        tell({ received: now, total })
      },
    })
    try {
      await tidy(root(), [engine?.name ?? '', ...Object.values(parts.models).map((m) => m.name)])
      await complete(engineFolder(), engineFiles(), how(0))
      await complete(folder, files, how(first))
    } catch (error) {
      if (!controller.signal.aborted) throw error
      await rm(folder, { recursive: true, force: true })
      return { problem: 'cancelled' }
    } finally {
      downloading = null
    }
    return {}
  },

  async cancel() {
    downloading?.abort()
    return {}
  },

  async remove(what) {
    if (listener || downloading) throw new ListeningError('failed', 'It is being used')
    await rm(modelFor(what?.model).folder, { recursive: true, force: true })
    // The engine can't do anything without a model.
    const left = (await readdir(root()).catch(() => [])).filter((name) => name !== engine?.name)
    if (left.length === 0) await rm(root(), { recursive: true, force: true })
    return {}
  },

  async start(what) {
    const { files, folder, kind } = modelFor(what?.model)
    if (!engine || !/^[a-z]{2,3}$/.test(what?.lang)) throw new ListeningError('failed')
    if (!(await isComplete(engineFolder(), engineFiles())) || !(await isComplete(folder, files))) {
      throw new ListeningError('damaged')
    }
    listener?.stop()
    listener = startListener()
    await listener.ask('start', {
      library: join(engineFolder(), engine.library),
      vad: join(engineFolder(), parts.voice.name),
      model: folder,
      kind,
      lang: what.lang,
    })
    return {}
  },
  async voice(what) {
    if (!listener) throw new ListeningError('failed', 'Not listening')
    return { found: await listener.ask('voice', what?.sound ?? null) }
  },
  async hear(what) {
    if (!listener) throw new ListeningError('failed', 'Not listening')
    return { heard: await listener.ask('hear', what?.sound) }
  },
  async stop() {
    listener?.stop()
    listener = null
    return {}
  },
}

/** Answers the page at `home`, and nothing else. @param {string} home */
export function listenForListening(home) {
  app.on('will-quit', () => {
    downloading?.abort()
    listener?.stop()
  })
  for (const [name, action] of Object.entries(actions)) {
    ipcMain.handle(`listening:${name}`, async (event, what) => {
      if (!engine || !event.senderFrame?.url.startsWith(home)) return { problem: 'failed' }
      try {
        return await action(what, (progress) => {
          if (!event.sender.isDestroyed()) event.sender.send('listening:progress', progress)
        })
      } catch (error) {
        if (error instanceof ListeningError) {
          return { problem: error.problem, detail: error.detail.slice(-400) }
        }
        const full = /** @type {any} */ (error)?.code === 'ENOSPC'
        return { problem: full ? 'space' : 'failed', detail: String(error) }
      }
    })
  }
}
