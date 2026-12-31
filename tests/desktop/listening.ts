// See tests/listening.ts.

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from '@playwright/test'
import { listens } from '../listening.ts'

const [wav = '', program] = process.argv.slice(2)
const folder = mkdtempSync(join(tmpdir(), 'dogear-listening-'))
const shots = 'test-results/desktop'
mkdirSync(shots, { recursive: true })

const app = await electron.launch({
  ...(program && { executablePath: program }),
  args: [...(program ? [] : ['.']), `--user-data-dir=${folder}`],
})
const page = await app.firstWindow()
try {
  await page.getByRole('button', { name: 'English' }).first().click()
  await page.getByRole('heading', { name: /library/ }).waitFor()
  await listens(page, wav, (name) => page.screenshot({ path: `${shots}/${name}.png` }))
  assert(!existsSync(join(folder, 'listening')), 'Something was left behind')
} catch (error) {
  await page.screenshot({ path: `${shots}/listening-failure.png`, fullPage: true }).catch(() => {})
  throw error
} finally {
  await app.close()
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
}
