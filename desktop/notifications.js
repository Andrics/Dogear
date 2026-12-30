// The study reminder and the news of a newer version, as Windows notifications. They also come
// while Dogear is closed: Windows' own scheduler starts it for a moment, without a window.
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { app, ipcMain, Notification, net } from 'electron'
import { isReminderDue, NOTHING, nextStart, readPlan, taskXml, toastXml } from './reminders.js'
import { findUpdate } from './update-file.js'

/** @typedef {import('./reminders.js').Kind} Kind */
/** @typedef {import('./reminders.js').Plan} Plan */

const run = promisify(execFile)

// Windows starts Dogear by this when a notification of a closed Dogear is clicked. The
// uninstaller knows it too.
const ACTIVATOR = '{6B3E0F0C-6A53-4F0B-9D0C-3C1E5B7A42D9}'

const possible = process.platform === 'win32' && app.isPackaged
const file = () => join(app.getPath('userData'), 'notifications.json')

/** @type {Plan} */
let plan = NOTHING
/** What each task in Windows' scheduler was made for. @type {Partial<Record<Kind, string>>} */
let scheduled = {}
/** The version that was already announced. */
let announced = ''

/** Opens or shows the window. */
let show = () => {}
/** Tells the page to ask what was clicked. */
let tell = () => {}
/** @type {Kind | null} */
let clicked = null

/** Without this, one that is still on the screen could lose its click. @type {Set<Notification>} */
const shown = new Set()

function load() {
  try {
    const saved = JSON.parse(readFileSync(file(), 'utf8'))
    plan = readPlan(saved.plan)
    scheduled = saved.scheduled ?? {}
    announced = String(saved.announced ?? '')
  } catch {
    // Nothing was asked for yet.
  }
}

async function save() {
  const part = `${file()}.part`
  await writeFile(part, JSON.stringify({ plan, scheduled, announced }))
  await rename(part, file())
}

/** @param {string[]} args */
const scheduler = (...args) =>
  run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'schtasks.exe'), args, {
    windowsHide: true,
  })

/** Tasks are shared by everyone who uses the computer. The uninstaller knows these names too. @param {Kind} kind */
const taskName = (kind) => `Dogear ${kind} (${process.env.USERNAME ?? ''})`

/** Makes, changes or removes a task. @param {Kind} kind @param {{ time: string, days: number[] } | null} wanted */
async function schedule(kind, wanted) {
  const name = taskName(kind)
  if (!wanted) {
    if (!(kind in scheduled)) return
    const there = await scheduler('/query', '/tn', name).catch(() => null)
    if (there) await scheduler('/delete', '/tn', name, '/f')
    delete scheduled[kind]
    return
  }
  // Moving Dogear to another folder changes this as well.
  const about = JSON.stringify([process.execPath, wanted.time, wanted.days])
  // Making it again would forget a start that Windows still has to catch up on.
  if (scheduled[kind] === about) {
    const there = await scheduler('/query', '/tn', name).catch(() => null)
    if (there) return
  }
  const start = nextStart(wanted.time, new Date())
  const xml = taskXml({ kind, program: process.execPath, start, days: wanted.days })
  const path = join(app.getPath('userData'), `${kind}-task.xml`)
  await writeFile(path, `\ufeff${xml}`, 'utf16le')
  try {
    await scheduler('/create', '/tn', name, '/xml', path, '/f')
    scheduled[kind] = about
  } finally {
    await rm(path, { force: true })
  }
}

/** The page asks at its own pace, and two at once would get in each other's way. */
let last = Promise.resolve()

/** @param {unknown} given @returns {Promise<{ problem?: 'refused' }>} */
function follow(given) {
  const done = last.then(async () => {
    plan = readPlan(given)
    try {
      await save()
      if (possible) {
        if (plan.reminder || plan.updates) listenForClicks()
        await schedule('reminder', plan.reminder)
        // Everyone gets the time they turned this on, so that not all of them ask at once.
        const { update } = scheduled
        const time = update ? JSON.parse(update)[1] : new Date().toTimeString().slice(0, 5)
        const days = [0, 1, 2, 3, 4, 5, 6]
        await schedule('update', plan.updates ? { time, days } : null)
      }
      return {}
    } catch {
      return { problem: /** @type {const} */ ('refused') }
    } finally {
      await save().catch(() => {})
    }
  })
  last = done.then(() => {})
  return done
}

/** @param {Kind} kind */
function open(kind) {
  clicked = kind
  show()
  tell()
}

let listening = false
/** Also puts what Windows needs for clicks on notifications in place, which `new` does. */
function listenForClicks() {
  if (listening || process.platform !== 'win32') return
  listening = true
  new Notification()
  Notification.handleActivation(({ arguments: about }) =>
    open(about.includes('tag=update') ? 'update' : 'reminder'),
  )
}

/** Shows a notification. Answers whether Windows took it. @param {Kind} kind @param {string} title @param {string} body */
function post(kind, title, body) {
  listenForClicks()
  return new Promise((/** @type {(taken: boolean) => void} */ answer) => {
    if (!Notification.isSupported()) return answer(false)
    const notification = new Notification({
      id: kind,
      title,
      body,
      ...(process.platform === 'win32' && { toastXml: toastXml(kind, title, body) }),
    })
    shown.add(notification)
    notification.on('click', () => open(kind))
    notification.on('show', () => answer(true))
    notification.on('failed', () => answer(false))
    // Some of these never come when notifications are turned off.
    setTimeout(() => answer(false), 5000)
    notification.show()
  })
}

const remind = () =>
  post('reminder', plan.reminder?.text || 'Time to study', 'Open Dogear and read a little.')

/** Does what Windows started Dogear for, if it is still needed. @param {Kind} kind */
export async function notify(kind) {
  if (kind === 'reminder') {
    if (isReminderDue(plan, new Date())) await remind()
    return
  }
  // Right after the computer wakes up, it may not be online yet.
  for (let tries = 3; plan.updates && tries > 0; tries--) {
    try {
      const offer = await findUpdate(app.getVersion(), (url, init) => net.fetch(url, init))
      if (!offer || offer.version === plan.seen || offer.version === announced) return
      const taken = await post(
        'update',
        `Dogear ${offer.version} is out`,
        "See what's new, and update in Settings.",
      )
      if (!taken) return
      announced = offer.version
      await save()
      return
    } catch {
      if (tries > 1) await wait(60_000)
    }
  }
}

/** @type {Record<string, (given: unknown) => unknown>} */
const actions = {
  set: follow,
  example: remind,
  clicked() {
    const kind = clicked
    clicked = null
    return kind
  },
}

/**
 * Answers the page at `home`, and nothing else.
 * @param {string} home
 * @param {{ show: () => void, tell: () => void }} window
 */
export function listenForNotifications(home, window) {
  show = window.show
  tell = window.tell
  if (process.platform === 'win32') app.setToastActivatorCLSID(ACTIVATOR)
  load()
  // Windows adds this when it starts Dogear for a click.
  const byClick = process.argv.includes('-Embedding')
  if (byClick || (possible && (plan.reminder || plan.updates))) listenForClicks()
  for (const [name, action] of Object.entries(actions)) {
    ipcMain.handle(`notifications:${name}`, (event, given) =>
      event.senderFrame?.url.startsWith(home) ? action(given) : null,
    )
  }
}
