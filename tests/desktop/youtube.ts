// Downloads a real video from the real YouTube with the desktop program, to see whether it still
// works. Never part of the automatic tests: YouTube changes, and it blocks computers like GitHub's.
//
//   npm run build:desktop && node tests/desktop/youtube.ts
//
// It uses Sintel, a film that the Blender Foundation shares under a Creative Commons license, in
// a small size, and puts everything in a temporary folder.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, type Page } from '@playwright/test'

const folder = mkdtempSync(join(tmpdir(), 'dogear-youtube-'))
const shots = 'test-results/desktop'
mkdirSync(shots, { recursive: true })

const app = await electron.launch({ args: ['.', `--user-data-dir=${join(folder, 'data')}`] })
const page = await app.firstWindow()
page.setDefaultTimeout(180_000)
await app.evaluate(({ app }, videos) => app.setPath('videos', videos), folder)

const started = Date.now()
const say = (text: string) => console.log(`${Math.round((Date.now() - started) / 1000)} s: ${text}`)
const text = (page: Page) => page.locator('main').innerText()

/** Waits for one of these, and stops at once when the page shows a problem instead. */
async function reach(what: Promise<unknown>) {
  const problem = page.locator('.youtube-problem').waitFor()
  problem.catch(() => {})
  await Promise.race([
    what,
    problem.then(async () => {
      await page
        .locator('.youtube-problem summary')
        .click({ timeout: 1000 })
        .catch(() => {})
      throw new Error(await text(page))
    }),
  ])
}

async function find() {
  await page.evaluate(() => {
    location.hash = '#/youtube'
  })
  await page.getByLabel('Link to the video').fill('https://www.youtube.com/watch?v=eRsGyueVLvQ')
  await page.getByRole('button', { name: 'Find the video' }).click()
  await reach(page.getByLabel('Sound quality').waitFor())
}

try {
  await page.getByRole('button', { name: 'English' }).first().click()
  await page.evaluate(() => {
    location.hash = '#/youtube'
  })
  await page.getByLabel(/only download what/).check()
  await page.getByRole('button', { name: 'Continue' }).click()

  await find()
  say('Got yt-dlp and found the video')
  const qualities = page.getByLabel('Video quality')
  say(`Qualities: ${(await qualities.locator('option').allInnerTexts()).join(' | ')}`)
  say(`Subtitles: ${await page.getByRole('combobox', { name: /^Subtitles/ }).innerText()}`)
  await page.screenshot({ path: `${shots}/youtube-found.png`, fullPage: true })
  const small = (await qualities.locator('option').allInnerTexts()).findIndex((t) =>
    t.startsWith('360p'),
  )
  await qualities.selectOption({ index: small })
  await page.getByRole('button', { name: /^Download \(/ }).click()
  await reach(page.waitForURL(/#\/watch\//))
  await page.waitForFunction(() => (document.querySelector('video')?.duration ?? 0) > 800)
  await page.getByLabel('Position').fill('600')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.waitForFunction(() => (document.querySelector('video')?.currentTime ?? 0) > 601)
  await page.screenshot({ path: `${shots}/youtube-watching.png` })
  const [file = ''] = readdirSync(join(folder, 'Dogear'))
  say(`Played ${file} from the middle, ${statSync(join(folder, 'Dogear', file)).size} bytes`)

  await find()
  await page.getByLabel('Only the sound').check()
  await page.getByLabel('Sound quality').selectOption({ index: 1 })
  await page.getByRole('button', { name: /^Download \(/ }).click()
  await reach(page.waitForURL(/#\/read\//))
  await page.locator('.text').getByText('blade', { exact: true }).first().waitFor()
  say('Made a lesson of only the sound')
  assert.deepEqual(readdirSync(join(folder, 'data', 'youtube', 'working')), [])
} catch (error) {
  await page.screenshot({ path: `${shots}/youtube-failure.png`, fullPage: true }).catch(() => {})
  throw error
} finally {
  await app.close()
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
}
