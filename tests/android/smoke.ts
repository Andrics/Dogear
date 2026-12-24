// Drives the installed Android app on a connected emulator or phone, to catch what a
// desktop browser can't: that it starts, keeps its data, and handles the back button.
// Run it with `npm run test:android` on a device where the app is freshly installed.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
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
    'am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/clip.webm',
  )
  await page.getByRole('link', { name: 'Add something' }).click()
  await page.getByLabel(/Open a file/).setInputFiles({
    name: 'clip.srt',
    mimeType: 'application/x-subrip',
    buffer: Buffer.from('1\n00:00:00,500 --> 00:00:11,000\nUn gato en la ventana.\n'),
  })
  await page.getByRole('button', { name: 'Choose a video' }).click()
  await device.wait({ text: /^clip(\.webm)?$/ })
  await device.screenshot({ path: `${shots}/chooser.png` })
  await device.tap({ text: /^clip(\.webm)?$/ })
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
