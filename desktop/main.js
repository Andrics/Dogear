// The desktop program: a window that shows the built app from the files that came with it.
import { isAbsolute, join, relative } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { app, BrowserWindow, Menu, nativeTheme, net, protocol, session, shell } from 'electron'
import { listenForDeepL } from './deepl.js'
import { listenForListening } from './listening/index.js'
import { listenForNotifications, notify } from './notifications.js'
import { startedFor } from './reminders.js'
import { listenForUpdates } from './updates.js'
import { listenForYouTube, serveDownload } from './youtube/index.js'

const files = fileURLToPath(new URL('../dist/', import.meta.url))

// Lessons and words are stored under this address. Changing it would leave them behind.
const home = 'app://dogear/'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
])

/** @type {BrowserWindow | undefined} */
let window

/** @param {string} url */
function openOutside(url) {
  if (/^(https?|mailto):/.test(url)) void shell.openExternal(url)
}

/** @param {Request} request */
function serve(request) {
  const { host, pathname } = new URL(request.url)
  const file = join(files, pathname === '/' ? 'index.html' : decodeURIComponent(pathname))
  const inside = relative(files, file)
  const download = host === 'dogear' && serveDownload(request)
  if (download) return download
  if (host !== 'dogear' || inside.startsWith('..') || isAbsolute(inside)) {
    return new Response('Not found', { status: 404 })
  }
  return net.fetch(pathToFileURL(file).href).catch(() => new Response('Not found', { status: 404 }))
}

function showWindow() {
  if (!window) return createWindow()
  if (window.isMinimized()) window.restore()
  window.focus()
}

function createWindow() {
  window = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 360,
    minHeight: 480,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1714' : '#e8eeea',
    webPreferences: { preload: fileURLToPath(new URL('preload.cjs', import.meta.url)) },
  })
  const { webContents } = window

  // The window only ever shows Dogear. Other links open in the browser or the email program.
  webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url)
    return { action: 'deny' }
  })
  webContents.on('will-navigate', (event) => {
    if (event.url.startsWith(home)) return
    event.preventDefault()
    openOutside(event.url)
  })

  webContents.on('context-menu', (_event, { isEditable, selectionText, editFlags }) => {
    if (isEditable) {
      Menu.buildFromTemplate([
        { role: 'cut', enabled: editFlags.canCut },
        { role: 'copy', enabled: editFlags.canCopy },
        { role: 'paste', enabled: editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll' },
      ]).popup()
    } else if (selectionText.trim()) {
      Menu.buildFromTemplate([{ role: 'copy' }]).popup()
    }
  })

  void window.loadURL(home)
}

// Two copies can't share the same storage, so a second start shows the open window.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.setAppUserModelId('io.github.andrics.dogear')
  app.on('second-instance', (_event, argv) => {
    const kind = startedFor(argv)
    if (kind) void notify(kind)
    // It may be here without a window, for a notification.
    else void app.whenReady().then(showWindow)
  })
  app.on('window-all-closed', () => app.quit())
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([{ role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }]),
    )
    session.defaultSession.setPermissionRequestHandler((_contents, permission, answer, details) =>
      answer(
        permission === 'persistent-storage' ||
          permission === 'fullscreen' ||
          // Videos are played from where they are. This covers reading a file again after a
          // restart, once the person has chosen it.
          (permission === 'fileSystem' &&
            'fileAccessType' in details &&
            details.fileAccessType === 'readable' &&
            !details.isDirectory),
      ),
    )
    // It would mark every word of the language being learned, and may download word lists.
    session.defaultSession.setSpellCheckerEnabled(false)
    protocol.handle('app', serve)
    listenForDeepL(home)
    listenForUpdates(home)
    listenForYouTube(home)
    listenForListening(home)
    listenForNotifications(home, {
      show: showWindow,
      tell: () => window?.webContents.send('notifications:click'),
    })
    const kind = startedFor(process.argv)
    if (!kind) return showWindow()
    // Windows starts Dogear again when the notification is clicked later on.
    void notify(kind)
      .then(() => wait(10_000))
      .finally(() => window || app.quit())
  })
}
