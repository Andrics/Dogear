// Updates the installed Windows program from inside it. The page can ask for each step, but not
// say what to download or run. Problems are answered with one word.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { app, ipcMain, net } from 'electron'
import { DamagedError, download, findUpdate, isIntact, tidy } from './update-file.js'

/** @typedef {import('./update-file.js').Offer} Offer */
/** @typedef {{ problem: 'unreachable' | 'damaged' | 'space' | 'refused' | 'cancelled' }} Problem */

// Not the folder for temporary files: the updated program is started by the installer, and can
// be given another one.
const folder = () => join(app.getPath('userData'), 'update')
/** @type {import('./update-file.js').Fetch} */
const fetch = (url, init) => net.fetch(url, init)

/** @type {Offer | null} */
let offer = null
/** Where the downloaded installer is. */
let installer = ''
/** @type {AbortController | null} */
let running = null

/** @param {any} error @returns {Problem} */
function problem(error) {
  if (error instanceof DamagedError) return { problem: 'damaged' }
  return { problem: error?.code === 'ENOSPC' ? 'space' : 'unreachable' }
}

/** @type {Record<string, (page: Electron.WebContents) => unknown>} */
const actions = {
  current: () => app.getVersion(),
  async check() {
    if (!running) {
      const found = await findUpdate(app.getVersion(), fetch)
      if (found?.sha256 !== offer?.sha256) installer = ''
      offer = found
    }
    return offer && { version: offer.version, size: offer.size, changelog: offer.changelog }
  },
  async download(page) {
    if (!offer || running) return { problem: 'cancelled' }
    running = new AbortController()
    const { signal } = running
    try {
      installer = await download(offer, folder(), {
        fetch,
        signal,
        onProgress: (received) => page.send('updates:progress', received),
      })
      return {}
    } catch (error) {
      return signal.aborted ? { problem: 'cancelled' } : problem(error)
    } finally {
      running = null
    }
  },
  cancel: () => running?.abort(),
  async install() {
    if (!offer || !installer) return { problem: 'damaged' }
    if (!(await isIntact(installer, offer))) return { problem: 'damaged' }
    // The installer finds the folder Dogear is in by itself, and opens Dogear again at the end.
    const setup = spawn(installer, ['--updated', '/S', '--force-run'], {
      detached: true,
      stdio: 'ignore',
    })
    try {
      await once(setup, 'spawn')
    } catch {
      return { problem: 'refused' }
    }
    setup.unref()
    app.quit()
    return {}
  },
}

/** Answers the page at `home`, and nothing else. @param {string} home */
export function listenForUpdates(home) {
  // Only an installed program can be replaced by an installer.
  const possible = process.platform === 'win32' && app.isPackaged
  if (possible) void tidy(folder(), app.getVersion()).catch(() => {})
  for (const [name, action] of Object.entries(actions)) {
    ipcMain.handle(`updates:${name}`, async (event) => {
      if (!possible || !event.senderFrame?.url.startsWith(home)) return null
      try {
        return await action(event.sender)
      } catch (error) {
        return problem(error)
      }
    })
  }
}
