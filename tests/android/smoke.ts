// Drives the installed Android app on a connected emulator or phone, to catch what a
// desktop browser can't: that it starts, keeps its data, and handles the back button.
// Run it with `npm run test:android` on a device where the app is freshly installed.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { _android as android, type Page } from '@playwright/test'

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

/** Finds a text anywhere on the screen, in other apps too, and gives its middle. */
const onScreen = async (text: RegExp) => {
  let seen: string[] = []
  for (let i = 0; i < 30; i++) {
    const xml = String(
      await device.shell(
        'uiautomator dump /sdcard/screen.xml >/dev/null 2>&1; cat /sdcard/screen.xml',
      ),
    )
    const nodes = [...xml.matchAll(/ text="([^"]*)"[^>]* bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)]
    seen = nodes.flatMap(([, label]) => (label ? [label] : []))
    const node = nodes.find(([, label]) => text.test(label ?? ''))
    if (node) {
      const [left = 0, top = 0, right = 0, bottom = 0] = node.slice(2).map(Number)
      return { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) }
    }
    await wait(1000)
  }
  throw new Error(`${text} is not on the screen. It shows: ${seen.join(' | ')}`)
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

  // Picks a video with Android's own file chooser, which hands over an address, not a copy.
  await device.push(readFileSync('tests/fixtures/clip.webm'), '/sdcard/Download/clip.webm')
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
  const file = await onScreen(/^clip(\.webm)?$/)
  await device.screenshot({ path: `${shots}/chooser.png` })
  await device.shell(`input tap ${file.x} ${file.y}`)
  await page.getByText('clip.webm').waitFor()
  await page.getByRole('button', { name: 'Add and watch' }).click()
  await playsVideo(page)
  await page.getByRole('button', { name: 'Full screen' }).click()
  await page.locator('.caption').filter({ hasText: 'Un gato' }).waitFor()
  await page.waitForFunction(() => innerWidth > innerHeight)
  await device.screenshot({ path: `${shots}/video.png` })
  await device.shell('input keyevent KEYCODE_BACK')
  await page.getByLabel('Scroll with the video').waitFor()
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
} catch (error) {
  await device.screenshot({ path: `${shots}/failure.png` }).catch(() => {})
  throw error
} finally {
  await device.close()
}
