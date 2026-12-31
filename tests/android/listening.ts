// See tests/listening.ts. The app has to be freshly installed, and built for the tests.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { _android as android } from '@playwright/test'
import { listens } from '../listening.ts'

const [wav = ''] = process.argv.slice(2)
const pkg = 'io.github.andrics.dogear'
const shots = 'test-results/android'
mkdirSync(shots, { recursive: true })

const [device] = await android.devices()
assert(device, 'No Android device is connected')
device.setDefaultTimeout(120_000)
await device.shell(`am start -W -n ${pkg}/.MainActivity`)
const page = await (await device.webView({ pkg })).page()
page.setDefaultTimeout(60_000)
const shoot = (name: string) => device.screenshot({ path: `${shots}/${name}.png` })
try {
  await page.getByRole('button', { name: 'English' }).first().click()
  await page.getByRole('heading', { name: /library/ }).waitFor()
  await listens(page, wav, shoot)
} catch (error) {
  await shoot('listening-failure').catch(() => {})
  console.log(String(await device.shell('logcat -d -t 300')).slice(-20000))
  throw error
} finally {
  await device.close()
}
