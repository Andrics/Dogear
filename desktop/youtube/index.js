// The downloader for the Windows app. Everything about it is in this folder, in src/youtube and
// in the Android app's own youtube folder, so that it can be taken out again.
// The page can name a video and the formats it wants. Problems are answered with one word.
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, ipcMain, net, utilityProcess } from 'electron'
import { serveFile } from './files.js'
import { fileNameFor, readInfo } from './info.js'
import { checkedId, checkedName, runTool, YouTubeError } from './run.js'
import { canHaveTool, DamagedError, getTool, hasTool } from './tool.js'

const tools = () => join(app.getPath('userData'), 'youtube')
const working = () => join(tools(), 'working')
/** Where finished videos go. They are the person's, so Dogear never deletes them. */
const videos = () => join(app.getPath('videos'), 'Dogear')

/** @type {AbortController | null} */
let running = null
/** The last video that was looked at. @type {ReturnType<typeof readInfo> | null} */
let seen = null

/** @param {string} id */
const folderFor = (id) => join(working(), id)

/** Deletes what was being worked on, but for one video. @param {string} [but] */
async function tidy(but) {
  for (const name of await readdir(working()).catch(() => [])) {
    if (name !== but) await rm(join(working(), name), { recursive: true, force: true })
  }
}

/** @param {string[]} parts @param {string} target @param {AbortSignal} signal */
function putTogether(parts, target, signal) {
  return /** @type {Promise<void>} */ (
    new Promise((resolve, reject) => {
      const script = fileURLToPath(new URL('../built/mux.js', import.meta.url))
      const child = utilityProcess.fork(script, [], { stdio: 'ignore' })
      const abort = () => child.kill()
      signal.addEventListener('abort', abort)
      child.once('exit', (code) => {
        signal.removeEventListener('abort', abort)
        if (code === 0) resolve()
        else if (signal.aborted) reject(new YouTubeError('cancelled'))
        else reject(new YouTubeError(code === 28 ? 'space' : 'failed', 'The parts did not fit'))
      })
      child.postMessage({ parts, target })
    })
  )
}

/** @param {string} folder @param {string} name @param {string} type */
function freeName(folder, name, type) {
  for (let n = 1; ; n++) {
    const file = `${name}${n > 1 ? ` (${n})` : ''}.${type}`
    if (!existsSync(join(folder, file))) return file
  }
}

/** @typedef {{ signal: AbortSignal, tell: (progress: object) => void }} Job */

/** @type {Record<string, (what: any, job: Job) => Promise<object>>} */
const actions = {
  /** Gets yt-dlp, or a newer one. */
  async prepare(_what, { signal, tell }) {
    await getTool({
      folder: tools(),
      fetch: (url, init) => net.fetch(url, init),
      signal,
      onProgress: (received, total) => tell({ received, total }),
    })
    return {}
  },

  async look(what, { signal }) {
    const id = checkedId(what?.id)
    if (!(await hasTool(tools()))) throw new YouTubeError('damaged')
    await tidy(id)
    const cwd = folderFor(id)
    await mkdir(cwd, { recursive: true })
    const args = ['-J', '--', `https://www.youtube.com/watch?v=${id}`]
    const answer = await runTool(args, { tools: tools(), cwd, signal })
    seen = readInfo(JSON.parse(answer))
    // The download goes on from this, so that YouTube isn't asked twice.
    await writeFile(join(cwd, 'info.json'), answer)
    // Only for show, so it may fail.
    const picture = await net
      .fetch(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, {
        credentials: 'omit',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      })
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .catch(() => null)
    return { video: seen, ...(picture && { picture: new Uint8Array(picture) }) }
  },

  async captions(what, { signal }) {
    const id = checkedId(what?.id)
    const track = checkedName(what?.track)
    const cwd = folderFor(id)
    await runTool(
      [
        '--load-info-json',
        'info.json',
        '--skip-download',
        what.auto ? '--write-auto-subs' : '--write-subs',
        '--sub-langs',
        // It takes patterns, where a dot is the only sign in a name that means something.
        track.replaceAll('.', '\\.'),
        '--sub-format',
        'json3',
        '-o',
        'captions',
      ],
      { tools: tools(), cwd, signal },
    )
    const name = (await readdir(cwd)).find((file) => file.endsWith('.json3'))
    // It only warns about captions that it couldn't get.
    if (!name) throw new YouTubeError('refused', 'The subtitles did not arrive')
    const captions = await readFile(join(cwd, name), 'utf8')
    await rm(join(cwd, name))
    return { captions }
  },

  async download(what, { signal, tell }) {
    const id = checkedId(what?.id)
    /** @type {string[]} */
    const names = (Array.isArray(what?.formats) ? what.formats : []).map(checkedName)
    const video = seen
    const formats = names.map((name) => video?.formats.find((f) => f.id === name))
    if (!video || video.id !== id || formats.length === 0) throw new YouTubeError('failed')
    const cwd = folderFor(id)
    const total = formats.reduce((n, f) => n + (f?.size ?? 0), 0)
    // The parts and the finished file are there together for a moment.
    const { bavail, bsize } = await statfs(cwd)
    if (bavail * bsize < total * 2) throw new YouTubeError('space')

    /** @type {Map<string, number>} */
    const arrived = new Map()
    await runTool(
      [
        '--load-info-json',
        'info.json',
        '--quiet',
        '--progress',
        '--newline',
        '--progress-delta',
        '0.5',
        '--progress-template',
        'download:DOGEAR %(info.format_id)s %(progress.downloaded_bytes)s',
        '-f',
        names.join(','),
        '-o',
        '%(format_id)s.%(ext)s',
      ],
      {
        tools: tools(),
        cwd,
        signal,
        onLine(line) {
          const [, name, bytes] = /DOGEAR (\S+) (\d+)/.exec(line) ?? []
          if (!name) return
          arrived.set(name, Number(bytes))
          tell({ received: [...arrived.values()].reduce((a, b) => a + b, 0), total })
        },
      },
    )
    const files = await readdir(cwd)
    const parts = names.map((name) => {
      const file = files.find((f) => f.startsWith(`${name}.`) && /\.(mp4|m4a|webm)$/.test(f))
      if (!file) throw new YouTubeError('failed', 'A part did not arrive')
      return join(cwd, file)
    })

    tell({ received: total, total, joining: true })
    const filmed = formats.some((f) => f?.video)
    const type = formats[0]?.type === 'webm' ? 'webm' : filmed ? 'mp4' : 'm4a'
    const whole = join(cwd, `whole.${type}`)
    await putTogether(parts, whole, signal)
    for (const part of parts) await rm(part, { force: true })
    const title = fileNameFor(video.title, id)
    // The page copies a recording into its own storage, like any other recording.
    if (!filmed) return { uri: `youtube/${id}/whole.${type}`, name: `${title}.${type}` }

    await mkdir(videos(), { recursive: true })
    const name = freeName(videos(), title, type)
    await move(whole, join(videos(), name))
    await tidy()
    return { uri: `videos/${encodeURIComponent(name)}`, name }
  },

  async clear() {
    await tidy()
    return {}
  },

  /** Takes yt-dlp off this computer. Videos stay. */
  async remove() {
    seen = null
    await rm(tools(), { recursive: true, force: true })
    return {}
  },
}

/** The folder for videos may be on another drive. @param {string} from @param {string} to */
async function move(from, to) {
  try {
    await rename(from, to)
  } catch (error) {
    if (/** @type {any} */ (error)?.code !== 'EXDEV') throw error
    const { copyFile } = await import('node:fs/promises')
    const part = `${to}.part`
    try {
      await copyFile(from, part)
      await rename(part, to)
    } finally {
      await rm(part, { force: true })
    }
  }
}

/** @param {any} error */
function answerFor(error) {
  if (error instanceof YouTubeError) return { problem: error.problem, detail: error.detail }
  if (error instanceof DamagedError) return { problem: 'damaged' }
  if (error?.code === 'ENOSPC') return { problem: 'space' }
  if (error?.name === 'AbortError') return { problem: 'cancelled' }
  return { problem: error instanceof TypeError || !error?.code ? 'unreachable' : 'failed' }
}

/** Answers for `app://dogear/videos/…` and `app://dogear/youtube/…`. @param {Request} request */
export function serveDownload(request) {
  const [, place, ...rest] = new URL(request.url).pathname.split('/').map(decodeURIComponent)
  const [first = '', second = ''] = rest
  if (place === 'videos' && rest.length === 1) return serveFile(videos(), first, request)
  if (place === 'youtube' && rest.length === 2 && /^[\w-]{11}$/.test(first)) {
    return serveFile(folderFor(first), second, request)
  }
  return null
}

/** Answers the page at `home`, and nothing else. @param {string} home */
export function listenForYouTube(home) {
  const possible = canHaveTool()
  app.on('will-quit', () => running?.abort())
  /** @param {Electron.IpcMainInvokeEvent} event */
  const allowed = (event) => possible && !!event.senderFrame?.url.startsWith(home)
  ipcMain.handle('youtube:has', async (event) => (allowed(event) ? hasTool(tools()) : null))
  ipcMain.handle('youtube:cancel', (event) => {
    if (allowed(event)) running?.abort()
  })
  for (const [name, action] of Object.entries(actions)) {
    ipcMain.handle(`youtube:${name}`, async (event, what) => {
      if (!allowed(event)) return { problem: 'failed' }
      // One thing at a time, which is also kinder to YouTube.
      if (running) return { problem: 'failed', detail: 'Something else is still running' }
      const job = new AbortController()
      running = job
      try {
        return await action(what, {
          signal: job.signal,
          tell: (progress) => {
            if (!event.sender.isDestroyed()) event.sender.send('youtube:progress', progress)
          },
        })
      } catch (error) {
        return job.signal.aborted ? { problem: 'cancelled' } : answerFor(error)
      } finally {
        running = null
      }
    })
  }
}
