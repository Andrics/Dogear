// Uses the desktop program the way a person would, to catch what a browser test can't:
// that it starts from its own files, keeps its data, and opens links outside.
//
//   npm run test:desktop                        the program from this folder, after a build
//   npm run test:desktop -- Dogear-Setup.exe newer/Dogear-Setup.exe
//                                               on Windows: installs, updates, moves and removes it.
//                                               The newer one says it is version 99.0.0.
//
// With an installer it replaces an installed Dogear and its data, so use it on a test machine.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, parse, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { _electron as electron, type Page } from '@playwright/test'
import { RELEASES } from '../../desktop/update-file.js'
import { LATER, serveReleases } from '../releases.ts'

const [installer, newer] = process.argv.slice(2)
assert(!installer === !newer, 'It takes both installers, or none')
const shots = 'test-results/desktop'
mkdirSync(shots, { recursive: true })

const programs = join(process.env.LOCALAPPDATA ?? '', 'Programs')
const usual = join(programs, 'Dogear')
let folder = usual
let program = join(folder, 'Dogear.exe')
const shortcut = join(process.env.APPDATA ?? '', 'Microsoft/Windows/Start Menu/Programs/Dogear.lnk')

const data = installer
  ? join(process.env.APPDATA ?? '', 'Dogear')
  : mkdtempSync(join(tmpdir(), 'dogear-'))

const updateFolder = join(data, 'update')

const powershell = (...args: string[]) =>
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], {
    encoding: 'utf8',
    timeout: 300_000,
  }).trim()

/** Checks that Dogear is in this folder and that the Start menu opens it from there. */
function installedIn(where: string) {
  folder = where
  program = join(folder, 'Dogear.exe')
  assert(existsSync(program), `Not installed in ${folder}. Programs has: ${readdirSync(programs)}`)
  assert(existsSync(shortcut), 'No Start menu shortcut')
  const opens = powershell(
    '-Command',
    `(New-Object -ComObject WScript.Shell).CreateShortcut('${shortcut}').TargetPath`,
  )
  assert.equal(opens.toLowerCase(), program.toLowerCase())
}

function install(where = folder) {
  assert(installer)
  execFileSync(installer, ['/S'], { timeout: 180_000 })
  installedIn(where)
}

/** Installs again through the installer's window, in a folder on the drive this runs from. */
function move() {
  assert(installer)
  const root = join(parse(process.cwd()).root, 'Dogear test')
  const taken = join(root, 'taken')
  rmSync(root, { recursive: true, force: true })
  mkdirSync(join(taken, 'Dogear'), { recursive: true })
  const notes = join(taken, 'Dogear', 'notes.txt')
  writeFileSync(notes, 'Not part of the program')

  const old = program
  const chosen = join(root, 'My programs')
  const script = ['-File', 'tests/desktop/choose-folder.ps1', '-Installer', resolve(installer)]
  console.log(powershell(...script, '-Refused', taken, '-Folder', chosen, '-Shots', resolve(shots)))
  installedIn(join(chosen, 'Dogear'))
  assert(!existsSync(old), 'The program is still in the old folder')
  assert(existsSync(notes), "A file that isn't Dogear's is gone")
  assert.deepEqual(readdirSync(join(taken, 'Dogear')), ['notes.txt'])
}

/** Updates to the later version from inside the program, which has to come back by itself. */
async function updateFromInside() {
  assert(newer)
  const releases = dirname(resolve(newer))
  writeFileSync(join(releases, 'Dogear.apk'), 'Not needed here')
  const { state, address, close } = await serveReleases(releases)
  const { app, page } = await open()
  await app.evaluate(
    ({ net }, [from, to]) => {
      const real = net.fetch
      net.fetch = (url, init) => real(String(url).replace(from as string, to as string), init)
    },
    [RELEASES, address],
  )
  // It looks for a newer version by itself when it starts, so it starts over.
  await page.evaluate(() => {
    location.hash = '#/settings'
    location.reload()
  })
  const updates = page.getByRole('region', { name: 'Updates' })
  await updates.getByText("What's new").click()
  await updates.getByText('A made-up change').waitFor()
  state.damaged = true
  const download = updates.getByRole('button', { name: /^Download/ })
  await download.click()
  await page.getByText("The download didn't arrive in one piece").waitFor()
  assert.deepEqual(readdirSync(updateFolder), [], 'A damaged installer was kept')
  state.damaged = false
  await download.click()
  const restart = updates.getByRole('button', { name: 'Restart and update' })
  await restart.waitFor()
  await page.screenshot({ path: `${shots}/update.png` })
  const closed = app.waitForEvent('close')
  await restart.click()
  await closed
  close()

  // Windows only gives a program a main window once it shows one.
  const running = `Get-Process Dogear -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProductVersion -like '${LATER}*' }`
  let where = ''
  for (let i = 0; i < 60 && !where; i++) {
    await wait(2000)
    where = powershell('-Command', `(${running}).Path`)
  }
  assert.equal(where.toLowerCase(), program.toLowerCase(), 'The later version did not open')
  installedIn(folder)
  for (let i = 0; i < 60 && existsSync(updateFolder) && readdirSync(updateFolder).length; i++) {
    await wait(1000)
  }
  const kept = readdirSync(updateFolder)
  // If it can't be deleted from here either, this says why.
  for (const name of kept) rmSync(join(updateFolder, name))
  assert.deepEqual(kept, [], 'The downloaded installer was kept')
  powershell('-Command', `$p = ${running}; [void]$p.CloseMainWindow(); $p.WaitForExit(30000)`)
  console.log(`Updated to ${LATER} from inside the program, which opened again by itself`)
}

async function open() {
  const app = await electron.launch(
    installer ? { executablePath: program } : { args: ['.', `--user-data-dir=${data}`] },
  )
  const page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (error) => {
    throw error
  })
  return { app, page }
}

const deepLKey = '00000000-test-0000-0000-000000000000:fx'
const clip = resolve('tests/fixtures/clip.webm')

const openStory = (page: Page) => page.getByRole('link', { name: 'La página doblada' }).click()

async function playsVideo(page: Page) {
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.waitForFunction(() => (document.querySelector('video')?.currentTime ?? 0) > 1)
  await page.getByRole('button', { name: 'Pause' }).click()
}

async function wordIsThere(when: string) {
  const { app, page } = await open()
  await page.getByRole('link', { name: 'clip', exact: true }).click()
  await playsVideo(page)
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await openStory(page)
  await page.locator('.word.s1').first().waitFor()
  await page.screenshot({ path: `${shots}/${when.replaceAll(' ', '-')}.png` })
  await app.close()
  console.log(`The word and the video were still there after ${when}`)
}

if (installer) {
  rmSync(data, { recursive: true, force: true })
  install()
  console.log('Installed, with a Start menu shortcut')
}

const { app, page } = await open()
try {
  // The stored words belong to this address, and encryption only works in a secure one.
  assert.equal(await page.evaluate(() => location.origin), 'app://dogear')
  assert(await page.evaluate(() => isSecureContext && !!crypto.subtle))
  await page.getByRole('button', { name: 'Español' }).click()
  await openStory(page)
  await page
    .locator('.text [data-t]')
    .filter({ hasText: /^mercado$/ })
    .click()
  await page.getByLabel('Meaning').fill('market')
  await page.getByLabel('Meaning').press('Enter')
  await page.locator('.word.s1').first().waitFor()
  await page.screenshot({ path: `${shots}/word.png` })
  console.log('Saved a word')

  // Links must open in the browser and leave the window where it is.
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    Object.assign(globalThis, { opened })
    shell.openExternal = async (url) => {
      opened.push(url)
    }
  })
  await page.getByRole('link', { name: 'Wiktionary' }).first().click()
  await page.evaluate(() => {
    location.hash = '#/settings'
  })
  // An ordinary click would wait for the page to change, which is what must not happen.
  await page.getByRole('link', { name: 'MyMemory' }).dispatchEvent('click')
  await page.locator('a[href^="mailto:"]').dispatchEvent('click')
  await wait(1000)
  const opened = await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
  assert.equal(opened.length, 3, `Opened: ${opened}`)
  assert.match(opened[0] ?? '', /^https:\/\/en\.wiktionary\.org\/wiki\/mercado/)
  assert.match(opened[1] ?? '', /^https:\/\/mymemory\.translated\.net/)
  assert.match(opened[2] ?? '', /^mailto:/)
  assert.equal(app.windows().length, 1)
  assert.match(page.url(), /^app:\/\/dogear\//)
  console.log('Links opened outside the program')

  // A dropped video plays from where it is. Playwright can't fill in the system's file chooser.
  await page.evaluate(() => {
    location.hash = '#/import'
  })
  await page.getByLabel(/Open a file/).setInputFiles({
    name: 'clip.srt',
    mimeType: 'application/x-subrip',
    buffer: Buffer.from('1\n00:00:00,500 --> 00:00:11,000\nUn gato en la ventana.\n'),
  })
  const target = await page.locator('.drop').boundingBox()
  assert(target)
  const devtools = await page.context().newCDPSession(page)
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await devtools.send('Input.dispatchDragEvent', {
      type,
      x: target.x + target.width / 2,
      y: target.y + target.height / 2,
      data: { items: [], files: [clip], dragOperationsMask: 1 },
    })
  }
  await page.getByText('clip.webm').waitFor()
  await page.getByRole('button', { name: 'Add and watch' }).click()
  await playsVideo(page)
  await page.getByRole('button', { name: 'Full screen' }).click()
  await page.locator('.caption').filter({ hasText: 'Un gato' }).waitFor()
  // The captions show at once, while the window takes a moment. If it is refused, this times out.
  await page.waitForFunction(() => !!document.fullscreenElement)
  await page.screenshot({ path: `${shots}/video.png` })
  await page.getByRole('button', { name: 'Leave full screen' }).click()
  console.log('Played a video with captions, on the full screen')

  // DeepL is stood in for, so what matters here is where the key ends up.
  await page.evaluate(() => {
    location.hash = '#/settings'
  })
  await app.evaluate(({ net }) => {
    const asked: string[] = []
    Object.assign(globalThis, { asked })
    net.fetch = async (url, init) => {
      if (!String(url).includes('deepl.com')) throw new Error('Not DeepL')
      asked.push(`${url} ${new Headers(init?.headers).get('authorization')}`)
      return Response.json({ translations: [{ text: 'From DeepL' }] })
    }
  })
  await page.getByLabel('DeepL API key').fill(deepLKey)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  if (process.platform === 'win32') {
    await page.getByRole('button', { name: 'Remove the key' }).waitFor()
    const asked = await app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)
    assert.deepEqual(asked, [`https://api-free.deepl.com/v2/translate DeepL-Auth-Key ${deepLKey}`])
    // Into another language than English, translating is always offered.
    await page.getByLabel('Translate into').selectOption('fr')
    await page.evaluate(() => {
      location.hash = '#/library'
    })
    await openStory(page)
    await page
      .locator('.text [data-t]')
      .filter({ hasText: /^libro$/ })
      .first()
      .click()
    await page.getByRole('button', { name: 'Translate', exact: true }).click()
    await page.getByText('From DeepL').waitFor()
    console.log('Translated with a DeepL key')
  } else {
    await page.getByText("This device can't keep the key safe").waitFor()
    console.log('Refused to keep a DeepL key without encryption')
  }

  // Shows whether the real services answer this address. They can be down, so it's only a note.
  const answers = await page.evaluate(() =>
    Promise.all(
      [
        'https://en.wiktionary.org/api/rest_v1/page/definition/mercado',
        'https://api.mymemory.translated.net/get?q=mercado&langpair=es%7Cen',
      ].map((url) =>
        fetch(url).then(
          (response) => `${new URL(url).host} ${response.status}`,
          (error) => `${new URL(url).host} ${error}`,
        ),
      ),
    ),
  )
  console.log(`Services: ${answers.join(', ')}`)

  if (process.platform === 'win32') {
    const voices = await page.evaluate(async () => {
      for (let i = 0; i < 20 && !speechSynthesis.getVoices().length; i++) {
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
      return speechSynthesis.getVoices().map((voice) => voice.name)
    })
    assert(voices.length > 0, 'No voices for reading aloud')
    console.log(`Voices: ${voices.join(', ')}`)
  }
} catch (error) {
  await page.screenshot({ path: `${shots}/failure.png` }).catch(() => {})
  throw error
} finally {
  await app.close()
}

assert(existsSync(join(data, 'deepl.key')) === (process.platform === 'win32'))
for (const file of readdirSync(data, { recursive: true, withFileTypes: true })) {
  if (!file.isFile()) continue
  const content = readFileSync(join(file.parentPath, file.name))
  for (const encoding of ['utf8', 'utf16le'] as const) {
    assert(
      !content.includes(Buffer.from(deepLKey, encoding)),
      `The key can be read in ${file.name}`,
    )
  }
}
console.log('No file has the DeepL key in it')

await wordIsThere('a restart')

if (installer) {
  install()
  await wordIsThere('an update')

  move()
  await wordIsThere('moving to another folder')
  // An update stays in the folder that was chosen.
  install()
  await wordIsThere('an update there')
  await updateFromInside()
  await wordIsThere('an update from inside')

  execFileSync(join(folder, 'Uninstall Dogear.exe'), ['/S'])
  // The uninstaller hands over to a copy of itself, so it is still working when it returns.
  for (let i = 0; i < 60 && (existsSync(program) || existsSync(shortcut)); i++) await wait(1000)
  assert(!existsSync(program), 'The program is still there after uninstalling')
  assert(!existsSync(shortcut), 'The shortcut is still there after uninstalling')
  console.log('Uninstalled')

  install(usual)
  await wordIsThere('installing again')
} else {
  rmSync(data, { recursive: true, force: true })
}
