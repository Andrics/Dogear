// Drives the installed Android app on a connected emulator or phone, to catch what a
// desktop browser can't: that it starts, keeps its data, and handles the back button.
// Run it with `npm run test:android -- <folder>` on a device where the app is freshly installed.
// The folder has a Dogear.apk of version 99.0.0, and both have to be built with
// DOGEAR_RELEASES=http://localhost:8765/
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { _android as android, type Page } from '@playwright/test'
import { KLEINES_XZ } from '../fixtures/kleines.ts'
import { playsSlower } from '../hearing.ts'
import { addRecording } from '../recording.ts'
import { LATER, serveReleases } from '../releases.ts'

const pkg = 'io.github.andrics.dogear'
const shots = 'test-results/android'
mkdirSync(shots, { recursive: true })

const [device] = await android.devices()
assert(device, 'No Android device is connected')
device.setDefaultTimeout(60_000)

const open = async () => {
  await device.shell(`am start -W -n ${pkg}/.MainActivity`)
  const page = await (await device.webView({ pkg })).page()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (error) => {
    throw error
  })
  return page
}

const playsVideo = async (page: Page) => {
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.waitForFunction(() => (document.querySelector('video')?.currentTime ?? 0) > 1)
  // Moving to a place needs the app to serve a part of the file.
  await page.getByLabel('Position').fill('9')
  await page.waitForFunction(() => (document.querySelector('video')?.currentTime ?? 0) > 9)
  await page.getByRole('button', { name: 'Pause' }).click()
}

/** Saves a lesson's recording with Android's own screen, and compares it byte for byte. */
const savesAudio = async (page: Page) => {
  const sum = await addRecording(page)
  await page.reload()
  await page.getByLabel('Options for La página doblada').click()
  await page.getByRole('button', { name: 'Save audio as a file' }).click()
  await onScreen(/^save$/i)
  await device.screenshot({ path: `${shots}/save-audio.png` })
  await tapOnScreen(/^save$/i)
  await page.getByText('Audio saved').waitFor()
  const saved = String(await device.shell('sha256sum /sdcard/Download/*.m4a'))
  assert.match(saved, new RegExp(`^${sum} .*/La página doblada\\.m4a\\s*$`))
  console.log('Saved the audio of a lesson as a file')
}

/** What the page and everything it runs take up, in MB. */
const memory = async () => {
  const running = String(await device.shell('ps -A -o RSS,NAME'))
  const pages = running.split('\n').filter((line) => /webview.*sandboxed/.test(line))
  return Math.round(pages.reduce((n, line) => n + Number.parseInt(line, 10), 0) / 1024)
}

/** Downloads the real word splitter from where it's published, and opens a lesson with it. */
const readsJapanese = async (page: Page) => {
  const goTo = (hash: string) =>
    page.evaluate((to) => {
      location.hash = to
    }, hash)
  await goTo('#/library')
  await page.getByLabel("Language you're learning").selectOption('ja')
  await page.getByRole('link', { name: '折られたページ' }).click()
  await page.getByRole('button', { name: 'Reader options' }).click()
  await page.getByLabel('Readings above words').selectOption('furigana')
  const before = await memory()
  let most = before
  const start = Date.now()
  await page.getByRole('button', { name: 'Download the Japanese word splitter' }).click()
  const shown = page.locator('.text rt').first().waitFor({ timeout: 120_000 })
  let waiting = true
  shown
    .finally(() => {
      waiting = false
    })
    .catch(() => {})
  while (waiting) most = Math.max(most, await memory())
  await shown
  await page.locator('.word').filter({ hasText: 'きます' }).first().waitFor()
  await device.screenshot({ path: `${shots}/furigana.png` })
  console.log(`Downloaded the word splitter and split a lesson in ${Date.now() - start} ms`)

  // A long text, once the memory of the first time was given back.
  await page.waitForTimeout(25_000)
  const after = await memory()
  await goTo('#/import')
  await page.getByRole('textbox', { name: 'Title' }).fill('長い')
  const text = Array.from({ length: 100 }, (_, i) => `私は友達と${i}回寿司を食べました。`)
  await page.getByRole('textbox', { name: /^Text/ }).fill(text.join('\n'))
  const again = Date.now()
  await page.getByRole('button', { name: 'Add and read' }).click()
  await page.locator('.text rt').first().waitFor()
  console.log(
    `Started it again and split ${text.join('').length} characters in ${Date.now() - again} ms`,
  )
  most = Math.max(most, await memory())
  console.log(`Memory of the page: ${before} MB before, at most ${most} MB, ${after} MB after`)
  await goTo('#/library')
  await page.getByLabel("Language you're learning").selectOption('es')
}

/** Finds a text or label anywhere on the screen, in other apps too, and gives its middle. */
const onScreen = async (text: RegExp, seconds = 30) => {
  let seen: string[] = []
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(1000)) {
    const xml = String(
      await device.shell(
        'rm -f /sdcard/screen.xml; uiautomator dump /sdcard/screen.xml >/dev/null 2>&1; cat /sdcard/screen.xml',
      ),
    )
    const nodes = [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => ({
      labels: [/ text="([^"]*)"/, / content-desc="([^"]*)"/].flatMap(
        (of) => of.exec(node)?.[1] || [],
      ),
      bounds: (/ bounds="([^"]*)"/.exec(node)?.[1]?.match(/\d+/g) ?? []).map(Number),
    }))
    seen = nodes.flatMap((node) => node.labels)
    const found = nodes.find((node) => node.labels.some((label) => text.test(label)))
    if (found) {
      const [left = 0, top = 0, right = 0, bottom = 0] = found.bounds
      return { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) }
    }
  }
  throw new Error(`${text} is not on the screen. It shows: ${seen.join(' | ')}`)
}
const tapOnScreen = async (text: RegExp, seconds?: number) => {
  const { x, y } = await onScreen(text, seconds)
  await device.shell(`input tap ${x} ${y}`)
}

/** Chooses a file on Android's own screen for that. */
const pickFile = async (name: RegExp) => {
  // It opens on recent files, which may not list a file that was only just put there.
  if (!(await onScreen(name, 8).catch(() => null))) {
    await tapOnScreen(/^Show roots$/)
    await device.screenshot({ path: `${shots}/chooser-places.png` })
    await tapOnScreen(/^Downloads$/)
  }
  await onScreen(name)
  await device.screenshot({ path: `${shots}/chooser.png` })
  await tapOnScreen(name)
}

/** Adds a StarDict dictionary, packed in the way that takes the most to open. */
const addsDictionary = async (page: Page) => {
  await device.push(Buffer.from(KLEINES_XZ, 'base64'), '/sdcard/Download/kleines.tar.xz')
  await page.evaluate(() => {
    location.hash = '#/settings'
  })
  await page.getByLabel('Language of the dictionary').selectOption('de')
  await page.getByRole('button', { name: 'Add from files' }).click()
  await pickFile(/^kleines(\.tar)?(\.xz)?$/)
  const remove = page.getByRole('button', { name: 'Remove Kleines Wörterbuch' })
  await remove.scrollIntoViewIfNeeded()
  await device.screenshot({ path: `${shots}/own-dictionary.png` })
  assert.match(await page.getByText(/^German, /).innerText(), /3 words/)
  await remove.click()
  await remove.waitFor({ state: 'detached' })
  console.log('Added a dictionary from a file, and removed it')
}

/** Goes back once the screen with this text shows. */
const goBackFrom = async (text: RegExp) => {
  await onScreen(text)
  await device.shell('input keyevent KEYCODE_BACK')
}

/** Every Dogear notification that Android holds. */
const notifications = async () =>
  String(await device.shell('dumpsys notification --noredact'))
    .split('NotificationRecord(')
    .filter((record) => record.startsWith('0x') && record.includes(`pkg=${pkg}`))
    .join('\n')

const untilNotified = async (text: string) => {
  for (let i = 0; i < 30; i++) {
    if ((await notifications()).includes(text)) return
    await wait(1000)
  }
  throw new Error(`No notification says ${text}. There is: ${await notifications()}`)
}

/** Turns on both kinds, and lets the reminder's alarm go off while the app is in the background. */
const reminds = async (page: Page) => {
  await page.evaluate(() => {
    location.hash = '#/settings'
  })
  const settings = page.getByRole('region', { name: 'Notifications' })
  await settings.getByText('Remind me to study').click()
  await tapOnScreen(/^Allow$/)
  // A time that has always just passed.
  await settings.getByLabel('At', { exact: true }).fill('00:00')
  await settings.getByLabel('What it says').fill('Ahora mismo')
  await settings.getByRole('button', { name: 'Show me one now' }).click()
  await untilNotified('Ahora mismo')
  await device.screenshot({ path: `${shots}/reminder-settings.png` })
  await settings.getByText('Tell me about new versions').click()
  await settings
    .getByLabel(/Tell me about new versions/)
    .and(page.locator(':checked'))
    .waitFor()

  // The device's own shell may not send this to the app, but its administrator may.
  const goOff = () => device.shell(`su 0 am broadcast -a ${pkg}.REMIND -n ${pkg}/.ReminderReceiver`)
  const alarms = async () =>
    String(await device.shell('dumpsys alarm')).split(`tag=*walarm*:${pkg}.REMIND`).length - 1
  assert((await alarms()) > 0, 'No alarm is set for the reminder')
  const today = await page.evaluate(() =>
    new Date().toLocaleDateString('en-US', { weekday: 'long' }),
  )
  await settings.getByLabel('What it says').fill('Hoy no')
  await settings.getByRole('button', { name: today }).click()
  await page.waitForTimeout(1000)
  await goOff()
  await wait(3000)
  assert(!(await notifications()).includes('Hoy no'), 'The reminder came on a day that is off')
  await settings.getByRole('button', { name: today }).click()
  await settings.getByLabel('What it says').fill('Hora de leer')
  await page.waitForTimeout(1000)
  await device.shell('input keyevent KEYCODE_HOME')
  await goOff()
  await untilNotified('Hora de leer')
  await device.shell('cmd statusbar expand-notifications')
  await onScreen(/^Hora de leer$/)
  await device.screenshot({ path: `${shots}/reminder.png` })
  await tapOnScreen(/^Hora de leer$/)
  await page.waitForFunction(() => !document.hidden)
  console.log('A reminder came while the app was in the background, and opened it')
}

/** The daily look for updates finds the later version, and tapping the news leads to it. */
const announces = async (page: Page) => {
  await page.evaluate(() => {
    location.hash = '#/library'
  })
  await device.shell('input keyevent KEYCODE_HOME')
  await device.shell(`cmd jobscheduler run -f ${pkg} 1`)
  const news = `Dogear ${LATER} is out`
  await untilNotified(news)
  await device.shell('cmd statusbar expand-notifications')
  await onScreen(new RegExp(`^${news}$`))
  await device.screenshot({ path: `${shots}/update-notification.png` })
  await tapOnScreen(new RegExp(`^${news}$`))
  await page.getByText(`${LATER} is out. Your words`).waitFor()
  assert.match(page.url(), /#\/settings$/)
  console.log('A later version was announced, and a tap led to it')
}

// The published app can't be driven from here, so this only sees that it starts with the same
// words in it, and that it is closed to a connected computer.
if (process.argv.includes('published')) {
  assert.match(String(await device.shell(`run-as ${pkg} ls 2>&1`)), /not debuggable/)
  await device.shell(`am start -W -n ${pkg}/.MainActivity`)
  await onScreen(/^Spanish library$/)
  await device.screenshot({ path: `${shots}/published.png` })
  await device.close()
  console.log('The published app starts, and is closed to a connected computer')
  process.exit()
}

const newer = process.argv[2]
assert(newer, 'It takes the folder with the later version')
writeFileSync(join(newer, 'Dogear-Setup.exe'), 'Not needed here')

try {
  let page = await open()
  await page.getByRole('button', { name: 'Español' }).click()
  await page.getByRole('link', { name: 'La página doblada' }).click()
  const word = () => page.locator('.text [data-t]').filter({ hasText: /^mercado$/ })
  await word().click()
  await page.getByLabel('Meaning').fill('market')
  await page.getByLabel('Meaning').press('Enter')
  await page.locator('.word.s1').first().waitFor()
  await device.screenshot({ path: `${shots}/word.png` })
  console.log('Saved a word')

  // The keyboard may still be open, and then the first press only closes that.
  await device.shell('input keyevent KEYCODE_ESCAPE')
  for (let i = 0; i < 2 && (await page.getByLabel('Selected word').count()); i++) {
    await device.shell('input keyevent KEYCODE_BACK')
    await page.waitForTimeout(1000)
  }
  assert.equal(await page.getByLabel('Selected word').count(), 0)
  await word().waitFor()
  await device.shell('input keyevent KEYCODE_BACK')
  await page.getByRole('heading', { name: 'Spanish library' }).waitFor()
  await device.screenshot({ path: `${shots}/library.png` })
  console.log('The back button closed the word, then the lesson')

  // The first time an app fills the screen, Android explains how to leave, on top of the app.
  // That note takes the first press of the back button.
  await device.shell('settings put secure immersive_mode_confirmations confirmed')
  // Picks a video with Android's own file chooser, which hands over an address, not a copy.
  await device.push(readFileSync('tests/fixtures/clip.webm'), '/sdcard/Download/clip.webm')
  await device.shell('touch /sdcard/Download/clip.webm')
  await device.shell(
    'content call --uri content://media --method scan_volume --arg external_primary',
  )
  const known = await device.shell(
    'content query --uri content://media/external/video/media --projection _display_name',
  )
  assert.match(String(known), /clip\.webm/, `Android doesn't know the video: ${known}`)
  await page.getByRole('link', { name: 'Add something' }).click()
  await page.getByLabel(/Open a file/).setInputFiles({
    name: 'clip.srt',
    mimeType: 'application/x-subrip',
    buffer: Buffer.from('1\n00:00:00,500 --> 00:00:11,000\nUn gato en la ventana.\n'),
  })
  await page.getByRole('button', { name: 'Choose a video' }).click()
  await pickFile(/^clip(\.webm)?$/)
  await page.getByText('clip.webm').waitFor()
  await page.getByRole('button', { name: 'Add and watch' }).click()
  await playsSlower(page)
  await playsVideo(page)

  // Syncing sends a video in parts, so the app has to be able to read just one.
  const clip = readFileSync('tests/fixtures/clip.webm')
  const read = await page.evaluate(async () => {
    const src = document.querySelector('video')?.src ?? ''
    const uri = src.replace(/^.*\/_capacitor_content_\//, 'content://')
    const { Capacitor } = window as unknown as {
      Capacitor: {
        nativePromise(
          plugin: string,
          method: string,
          options: object,
        ): Promise<{ size?: number; data?: string }>
      }
    }
    const { size } = await Capacitor.nativePromise('Videos', 'check', { uri })
    const { data } = await Capacitor.nativePromise('Videos', 'read', {
      uri,
      start: 1000,
      length: 2000,
    })
    return { size, data }
  })
  assert.equal(read.size, clip.length)
  assert.equal(read.data, clip.subarray(1000, 3000).toString('base64'))
  console.log('Read a part of the video')
  await page.getByRole('button', { name: 'Full screen' }).click()
  await page.locator('.caption').filter({ hasText: 'Un gato' }).waitFor()
  await page.waitForFunction(() => innerWidth > innerHeight)
  await device.screenshot({ path: `${shots}/video.png` })
  await device.shell('input keyevent KEYCODE_BACK')
  await page.getByLabel('Scroll with the video').waitFor()
  assert.match(page.url(), /#\/watch\//, 'The back button left the video')
  await page.waitForFunction(() => innerWidth < innerHeight)
  console.log('Played a video on the full screen, sideways')

  // A made-up key goes through Android's key store to DeepL itself, which refuses it.
  const key = '00000000-test-0000-0000-000000000000:fx'
  await page.evaluate(() => {
    location.hash = '#/settings'
  })
  await page.getByLabel('DeepL API key').fill(key)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const outcome = page.getByText(/DeepL didn't accept this key|DeepL couldn't be reached/)
  await outcome.waitFor()
  console.log(`DeepL: ${await outcome.textContent()}`)
  const remove = page.getByRole('button', { name: 'Remove the key' })
  if (await remove.isVisible()) await remove.click()
  await page.getByLabel('DeepL API key').waitFor()
  const log = await device.shell('logcat -d')
  assert(!log.includes(key), "The key is in the phone's log")
  await readsJapanese(page)
  await addsDictionary(page)
  await page.evaluate(() => {
    location.hash = '#/library'
  })

  await device.shell(`am force-stop ${pkg}`)
  page = await open()
  await page.getByRole('link', { name: 'clip', exact: true }).click()
  await playsVideo(page)
  await page.getByRole('link', { name: 'Back to the library' }).click()
  console.log('The video still played after a restart')
  await page.getByRole('link', { name: 'La página doblada' }).click()
  await page.locator('.word.s1').first().waitFor()
  await device.screenshot({ path: `${shots}/reopened.png` })
  console.log('The word was still there after a restart')

  // Nothing is asked of YouTube here. The parts that do the work are tested by themselves.
  const wrong = await page.evaluate(() =>
    (
      window as unknown as {
        Capacitor: { nativePromise(plugin: string, method: string, what: object): Promise<object> }
      }
    ).Capacitor.nativePromise('YouTube', 'look', { id: '--x' }),
  )
  assert.equal((wrong as { problem: string }).problem, 'gone')
  await page.evaluate(() => {
    location.hash = '#/import'
  })
  await page.getByRole('link', { name: 'Download from YouTube' }).click()
  await page.getByText('Before you download').waitFor()
  await device.screenshot({ path: `${shots}/youtube.png` })
  await page.evaluate(() => {
    location.hash = '#/library'
  })
  console.log('Offered to download from YouTube')

  const listening = await page.evaluate(async () => {
    const { nativePromise } = (
      window as unknown as {
        Capacitor: { nativePromise(plugin: string, method: string, what: object): Promise<object> }
      }
    ).Capacitor
    return [
      await nativePromise('Listening', 'info', {}),
      await nativePromise('Listening', 'start', { model: 'small', lang: 'es' }),
    ]
  })
  assert.deepEqual((listening[0] as { models: string[] }).models, [])
  assert.equal((listening[1] as { problem: string }).problem, 'damaged')
  console.log('Ready to make subtitles by listening')
  await savesAudio(page)

  await reminds(page)

  // Updates to a later version. It notices that one by itself when it starts.
  const { state, close } = await serveReleases(newer, 8765)
  execFileSync('adb', ['reverse', 'tcp:8765', 'tcp:8765'])
  await announces(page)
  await device.shell(`am force-stop ${pkg}`)
  page = await open()
  const notice = page.getByRole('complementary', { name: 'Update' })
  await notice.getByText(`Dogear ${LATER} is out`).waitFor()
  await notice.getByText("What's new").click()
  await notice.getByText('A made-up change').waitFor()
  state.damaged = true
  await notice.getByRole('button', { name: /^Download/ }).click()
  await page.getByText("The download didn't arrive in one piece").waitFor()
  state.damaged = false
  await notice.getByRole('button', { name: /^Download/ }).click()
  await notice.getByRole('button', { name: 'Install' }).waitFor()
  await device.screenshot({ path: `${shots}/update.png` })
  await notice.getByRole('button', { name: 'Install' }).click()
  // Android's own screens from here on. The first time, it wants Dogear to be allowed to do this.
  await onScreen(/allowed to install unknown apps/)
  await device.screenshot({ path: `${shots}/update-allow.png` })
  await tapOnScreen(/^Settings$/)
  await tapOnScreen(/^Allow from this source$/)
  for (let i = 0; i < 20; i++) {
    const allowed: string = String(await device.shell(`appops get ${pkg} REQUEST_INSTALL_PACKAGES`))
    if (allowed.includes('allow')) break
    assert(i < 19, `Android still doesn't allow it: ${allowed}`)
    await wait(500)
  }
  await device.screenshot({ path: `${shots}/update-allowed.png` })
  // Android then asks by itself, on top of the settings.
  const question = /want to update this app/
  await onScreen(question, 90)
  // Going back closes that question, and then the settings. Dogear asks again.
  await device.shell('input keyevent KEYCODE_BACK')
  await goBackFrom(/^Allow from this source$/)
  await onScreen(question, 90)
  // Saying no leads back to Dogear, where it can be asked once more.
  await tapOnScreen(/^Cancel$/)
  await notice.getByRole('button', { name: 'Install' }).click()
  await onScreen(question, 90)
  console.log('Asked again after the question was closed by going back')
  await device.screenshot({ path: `${shots}/update-confirm.png` })
  await tapOnScreen(/^Update$/)
  // Dogear hands it to Android itself, so no screen of an installer can get stuck.
  const installed = async () =>
    String(await device.shell(`dumpsys package ${pkg} | grep versionName`)).includes(LATER)
  for (let i = 0; !(await installed()); i++) {
    assert(i < 120, "The update wasn't installed within two minutes")
    await wait(1000)
  }
  close()
  await device.shell('cmd statusbar expand-notifications')
  await onScreen(new RegExp(`^Dogear is now version ${LATER.replaceAll('.', '\\.')}$`))
  await device.screenshot({ path: `${shots}/update-done.png` })
  await device.shell('cmd statusbar collapse')
  page = await open()
  await page.getByRole('link', { name: 'La página doblada' }).click()
  await page.locator('.word.s1').first().waitFor()
  await page.evaluate(() => {
    location.hash = '#/settings'
  })
  await page.getByText(`You have Dogear ${LATER}`).waitFor()
  assert.equal(await device.shell(`run-as ${pkg} ls cache/updates`).then(String), '')
  console.log(`Updated to ${LATER} from inside the app, and the word is still there`)
} catch (error) {
  await device.screenshot({ path: `${shots}/failure.png` }).catch(() => {})
  // Android closes its own install screens without a word. Its log says why.
  const about =
    /installer|unknown ?sources|verif|finsky|protect|PackageManager|ActivityTaskManager|AndroidRuntime/i
  const lines = String(await device.shell('logcat -d -v time').catch(() => '')).split('\n')
  console.log(
    lines
      .filter((line) => about.test(line))
      .slice(-120)
      .join('\n'),
  )
  throw error
} finally {
  await device.close()
}
