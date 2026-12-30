// Running yt-dlp. It only ever gets options that are written here, a video's id and the names of
// formats that it gave itself.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { problemIn } from './info.js'
import { toolIn } from './tool.js'

export class YouTubeError extends Error {
  /** @param {import('./info.js').Problem} problem @param {string} [detail] */
  constructor(problem, detail = '') {
    super(problem)
    this.problem = problem
    this.detail = detail
  }
}

/** @param {unknown} id @returns {string} */
export function checkedId(id) {
  if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) throw new YouTubeError('gone')
  return id
}

/** @param {unknown} name */
export function checkedName(name) {
  if (typeof name !== 'string' || !/^\w[\w.-]{0,40}$/.test(name)) throw new YouTubeError('failed')
  return name
}

/** @param {string} tools @param {string} runtime Something that can be Node when it's told to. */
const options = (tools, runtime) => [
  // Nothing on this computer may change what it does.
  '--ignore-config',
  '--no-plugin-dirs',
  '--no-remote-components',
  // YouTube's pages have a riddle in JavaScript. Dogear can run it, so nothing else is needed.
  '--no-js-runtimes',
  '--js-runtimes',
  `node:${runtime}`,
  '--cache-dir',
  join(tools, 'cache'),
  '--encoding',
  'utf-8',
  '--no-playlist',
  '--socket-timeout',
  '30',
  // The video comes in pieces of 10 MB, since YouTube slows down whoever asks for more at once.
  // It does that by itself. If YouTube is still slow, it asks for a new address.
  '--throttled-rate',
  '100K',
  '--retries',
  '5',
  '--fragment-retries',
  '5',
  '--retry-sleep',
  'exp=1:20',
  '--extractor-retries',
  '1',
  // Dogear puts the parts together itself.
  '--fixup',
  'never',
]

/** @param {import('node:child_process').ChildProcess} child */
function stop(child) {
  if (process.platform === 'win32') {
    // yt-dlp.exe starts itself a second time, and that one has to stop too.
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    }).on('error', () => child.kill())
  } else child.kill()
}

/**
 * @param {string[]} args
 * @param {{ tools: string, cwd: string, signal: AbortSignal, onLine?: (line: string) => void, program?: string, runtime?: string }} how
 * @returns {Promise<string>} what it printed, unless `onLine` takes it
 */
export function runTool(args, { tools, cwd, signal, onLine, program, runtime }) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new YouTubeError('cancelled'))
    const child = spawn(
      program ?? toolIn(tools),
      [...options(tools, runtime ?? process.execPath), ...args],
      {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        // It passes this on to the program that solves the riddle, which is Dogear itself.
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      },
    )
    let out = ''
    let log = ''
    const abort = () => stop(child)
    signal.addEventListener('abort', abort)
    child.stdout.setEncoding('utf8').on('data', (text) => {
      out += text
      if (!onLine) return
      const lines = out.split(/\r?\n/)
      out = lines.pop() ?? ''
      for (const line of lines) onLine(line)
    })
    child.stderr.setEncoding('utf8').on('data', (text) => {
      log = (log + text).slice(-20_000)
    })
    child.on('error', () => reject(new YouTubeError('failed', "yt-dlp couldn't be started")))
    child.on('close', (code) => {
      signal.removeEventListener('abort', abort)
      if (signal.aborted) return reject(new YouTubeError('cancelled'))
      if (code === 0) return resolve(out)
      const lines = log.trim().split('\n')
      const last = lines.findLast((line) => line.startsWith('ERROR')) ?? lines.at(-1)
      reject(new YouTubeError(problemIn(log), last?.slice(0, 400)))
    })
  })
}
