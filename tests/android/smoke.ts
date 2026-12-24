// Drives the installed Android app on a connected emulator or phone, to catch what a
// desktop browser can't: that it starts, keeps its data, and handles the back button.
// Run it with `npm run test:android` on a device where the app is freshly installed.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { _android as android } from '@playwright/test'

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

  await device.shell(`am force-stop ${pkg}`)
  page = await open()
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
