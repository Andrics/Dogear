import { expect, type Page, test } from '@playwright/test'
import { heard, listenIn } from '../hearing'
import { addPicture, audioMode, begin, choose, openStory, STORY, wav, word } from './helpers'

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => {
    throw error
  })
})

const TITLE = 'Un título muy largo que nunca cabría entero en lo alto de un teléfono'
const LINES = ['El gato va al mercado.', 'Compra un libro.', 'Vuelve a casa.', 'Duerme.']

/** A recording of 12 seconds with a line every 3. */
async function addRecording(page: Page, timed = true, sound = wav(12)) {
  await begin(page)
  await listenIn(page)
  await page.goto('/#/import')
  const srt = LINES.map(
    (line, i) => `${i + 1}\n00:00:0${i * 3},000 --> 00:00:0${i * 3 + 2},000\n${line}\n`,
  )
  await page.getByLabel(/Open a file/).setInputFiles(
    timed
      ? {
          name: `${TITLE}.srt`,
          mimeType: 'application/x-subrip',
          buffer: Buffer.from(srt.join('\n').replace('00:00:011', '00:00:11')),
        }
      : { name: `${TITLE}.txt`, mimeType: 'text/plain', buffer: Buffer.from(LINES.join('\n\n')) },
  )
  await choose(page, 'Choose audio', { name: 'a.wav', mimeType: 'audio/wav', buffer: sound })
  await page.getByRole('button', { name: 'Add and read' }).click()
  await expect(word(page, 'mercado')).toBeVisible()
}

const audio = (page: Page) =>
  page.locator('audio').evaluate((el: HTMLAudioElement) => ({
    time: el.currentTime,
    paused: el.paused,
  }))
const current = (page: Page) => page.locator('.room [aria-current]')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('a lesson starts with its whole title and its picture, which scroll away', async ({
  page,
}) => {
  await addRecording(page)
  const title = page.getByRole('heading', { name: TITLE })
  await expect(title).toBeInViewport({ ratio: 1 })
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(page.locator('.reader-head h1')).toHaveCount(0)

  await page.goto('/#/library')
  await addPicture(page)
  await openStory(page)
  await expect(page.locator('.lesson-title img')).toBeVisible()
  await expect(page.getByRole('heading', { name: STORY })).toBeVisible()
})

test('the player is a button that opens and closes, and keeps playing', async ({ page }) => {
  await addRecording(page)
  await expect(button(page, 'Play')).toHaveCount(0)
  await button(page, 'Listen').click()
  await button(page, 'Forward 5 seconds').click()
  await button(page, 'Forward 5 seconds').click()
  await button(page, 'Back 5 seconds').click()
  await expect.poll(async () => (await audio(page)).time).toBeCloseTo(5, 0)
  await button(page, 'Play').click()
  await button(page, 'Close the player').click()
  await expect(button(page, 'Listen')).toBeVisible()
  expect((await audio(page)).paused).toBe(false)
})

test('audio mode follows the recording, and waits while a word is open', async ({ page }) => {
  await addRecording(page)
  await audioMode(page)
  await expect(page.getByText('0:00 / 0:12')).toBeVisible()
  await button(page, 'Next line').click()
  await expect(current(page)).toHaveText('Compra un libro.')
  await button(page, 'Play').click()

  await word(page, 'libro').click()
  await expect(page.locator('.popup h2')).toHaveText('libro')
  expect((await audio(page)).paused).toBe(true)
  await button(page, 'Close').click()
  await expect.poll(async () => (await audio(page)).paused).toBe(false)
  await expect(word(page, 'libro')).toHaveClass(/s1/)
  await expect(current(page)).toHaveText('Vuelve a casa.')

  await button(page, 'Pause').click()
  await button(page, 'Bookmark this place').click()
  await expect(page.locator('.track-mark')).toHaveCount(1)
  const { time } = await audio(page)
  await button(page, 'Leave audio mode').click()
  await expect(page.locator('.bookmarked')).toHaveText('Vuelve a casa.')
  expect((await audio(page)).time).toBeCloseTo(time, 1)
})

test('repeats a line until told otherwise', async ({ page }) => {
  await addRecording(page)
  await audioMode(page)
  await page.getByLabel('Position').fill('4.4')
  await button(page, 'Repeat this line').click()
  await button(page, 'Play').click()
  // The line lasts from 3 to 5.
  await expect.poll(async () => (await audio(page)).time).toBeLessThan(4)
  await page.waitForTimeout(2500)
  const { time, paused } = await audio(page)
  expect(paused).toBe(false)
  expect(time).toBeGreaterThanOrEqual(2.9)
  expect(time).toBeLessThan(5.3)
  await button(page, 'Repeat this line').click()
  await expect.poll(async () => (await audio(page)).time, { timeout: 9000 }).toBeGreaterThan(5.5)
})

test('audio mode works without subtitles, and offers to make them', async ({ page }) => {
  await addRecording(page, false)
  await audioMode(page)
  await expect(page.locator('.room')).toContainText('Vuelve a casa.')
  await expect(button(page, 'Next line')).toHaveCount(0)
  await expect(button(page, 'Repeat the recording')).toBeVisible()
  await button(page, 'Play').click()
  await expect.poll(async () => (await audio(page)).time).toBeGreaterThan(0.3)
  await page.getByRole('link', { name: 'Make subtitles' }).click()
  await expect(page.getByRole('heading', { name: 'Subtitles', exact: true })).toBeVisible()
})

test('audio mode works from the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones have no keyboard')
  await addRecording(page)
  await audioMode(page)
  await page.keyboard.press('ArrowDown')
  await expect(current(page)).toHaveText('Compra un libro.')
  await page.keyboard.press('ArrowRight')
  await expect.poll(async () => (await audio(page)).time).toBeCloseTo(8, 0)
  await page.keyboard.press('p')
  await expect.poll(async () => (await audio(page)).paused).toBe(false)
  await word(page, 'gato').click()
  await page.keyboard.press('3')
  await page.keyboard.press('Escape')
  await expect(page.locator('.popup')).toHaveCount(0)
  await expect(word(page, 'gato')).toHaveClass(/s3/)
  await page.keyboard.press('Escape')
  await expect(page.locator('.room')).toHaveCount(0)
})

test('keeps the pitch at every speed', async ({ page }) => {
  await addRecording(page, true, wav(12, { hz: 440 }))
  await audioMode(page)
  const near = () => expect.poll(() => heard(page)).toBeGreaterThan(425)
  const speed = page.getByLabel('Speed')
  await speed.selectOption('0.7')
  await button(page, 'Play').click()
  await near()
  await page.waitForTimeout(700)
  expect(Math.abs((await heard(page)) - 440)).toBeLessThan(12)
  for (const rate of ['1.5', '1', '0.8']) {
    await speed.selectOption(rate)
    await page.getByLabel('Position').fill('2')
    await page.waitForTimeout(900)
    expect(Math.abs((await heard(page)) - 440), `at ${rate}`).toBeLessThan(12)
  }
  await button(page, 'Pause').click()
  // Everything rests after a while, and has to wake up again.
  await page.waitForTimeout(1800)
  const { time } = await audio(page)
  await button(page, 'Play').click()
  await expect.poll(async () => (await audio(page)).time).toBeGreaterThan(time + 0.5)
})

test('draws the recording from its sound, with or without subtitles', async ({ page }) => {
  await addRecording(page, false, wav(12, { hz: 440, from: 6 }))
  await audioMode(page)
  const heights = () =>
    page
      .locator('.track-bars:not(.track-done) i')
      .evaluateAll((bars) => bars.map((bar) => (bar as HTMLElement).style.height))
  const drawn = [...new Array(48).fill('18%'), ...new Array(48).fill('100%')]
  await expect.poll(heights).toEqual(drawn)
  // It's kept, so the next time it's there at once.
  await page.reload()
  await audioMode(page)
  await expect.poll(heights).toEqual(drawn)
})
