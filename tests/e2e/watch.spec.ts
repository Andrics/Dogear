import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { heard, listenIn } from '../hearing'
import { begin, putVideo, word } from './helpers'

const clip = readFileSync('tests/fixtures/clip.webm')

const SRT = `1
00:00:00,500 --> 00:00:03,000
El gato va al mercado.

2
00:00:04,000 --> 00:00:07,000
Compra un libro viejo. Es barato.

3
00:00:07,500 --> 00:00:11,000
Después vuelve a casa.
`
const srt = {
  name: 'serie.srt',
  mimeType: 'application/x-subrip',
  buffer: Buffer.from(SRT),
}

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => {
    throw error
  })
})

async function addVideo(page: Page, subtitles = true) {
  await page.goto('/#/import')
  if (subtitles) await page.getByLabel(/Open a file/).setInputFiles(srt)
  await page.getByRole('button', { name: 'Choose a video' }).click()
  await page.getByRole('button', { name: 'Add and watch' }).click()
}

const video = (page: Page) => page.getByLabel('Video', { exact: true })
const at = (page: Page) => video(page).evaluate((el: HTMLVideoElement) => el.currentTime)
const paused = (page: Page) => video(page).evaluate((el: HTMLVideoElement) => el.paused)
const ready = (page: Page) =>
  expect
    .poll(() => video(page).evaluate((el: HTMLVideoElement) => el.readyState))
    .toBeGreaterThan(1)
const current = (page: Page) => page.locator('.line[aria-current]')

test('plays a video with its subtitles below, and a tapped word opens beside it', async ({
  page,
}) => {
  await putVideo(page, 'serie.webm', clip)
  await begin(page)
  await addVideo(page)
  await ready(page)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(current(page)).toContainText('El gato')

  await word(page, 'mercado').click()
  await expect.poll(() => paused(page)).toBe(true)
  await page.getByRole('button', { name: 'market', exact: true }).click()
  await expect(word(page, 'mercado')).toHaveClass(/s1/)
  await page.getByRole('button', { name: 'Close' }).click()
  await expect.poll(() => paused(page)).toBe(false)
  await expect(current(page)).toContainText('Compra')

  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByRole('button', { name: 'Previous line' }).click()
  await page.getByRole('button', { name: 'Play from 0:07' }).click()
  await expect(current(page)).toContainText('Después')
  await page.getByRole('button', { name: 'Pause' }).click()
  const stopped = await at(page)

  await page.getByRole('link', { name: 'Back to the library' }).click()
  await expect(page.getByText('with video')).toBeVisible()
  await page.getByRole('link', { name: 'serie', exact: true }).click()
  await ready(page)
  expect(await at(page)).toBeCloseTo(stopped, 0)
  await page.goto('/#/stats')
  await expect(page.getByRole('listitem').filter({ hasText: 'Watching' })).toContainText('<1 min')
})

test('remembers the file after a restart, without a copy of it', async ({ playwright }, info) => {
  // Private windows, which tests normally run in, can't remember files.
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL } = info.project.use
  const context = await playwright.chromium.launchPersistentContext(info.outputPath('profile'), {
    serviceWorkers: 'block',
    ...(viewport && { viewport }),
    ...(userAgent && { userAgent }),
    ...(deviceScaleFactor && { deviceScaleFactor }),
    ...(isMobile && { isMobile }),
    ...(hasTouch && { hasTouch }),
    ...(baseURL && { baseURL }),
  })
  try {
    const page = await context.newPage()
    await putVideo(page, 'serie.webm', clip)
    await begin(page)
    await addVideo(page)
    await ready(page)
    await page.reload()
    await ready(page)
    await expect(word(page, 'gato')).toBeVisible()
  } finally {
    await context.close()
  }
})

test('fills the screen with captions, and dragging over words translates them', async ({
  page,
}) => {
  await putVideo(page, 'serie.webm', clip)
  await begin(page)
  await addVideo(page)
  await ready(page)
  await page.getByRole('button', { name: 'Full screen' }).click()
  await expect(page.locator('.caption')).toHaveCount(0)
  await page.getByRole('button', { name: 'Next line' }).click()
  await page.getByRole('button', { name: 'Next line' }).click()
  await expect(page.locator('.caption')).toHaveText('Compra un libro viejo. Es barato.')

  const from = await word(page, 'libro').boundingBox()
  const to = await word(page, 'viejo').boundingBox()
  if (!from || !to) throw new Error('The caption is not shown')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
  await page.mouse.up()
  const popup = page.getByLabel('Translation')
  await expect(popup.getByRole('heading')).toHaveText('libro viejo')
  await expect(popup.getByText('A translation')).toBeVisible()
  await popup.getByRole('button', { name: 'Translate the whole line' }).click()
  await expect(popup.getByRole('heading')).toHaveText('Compra un libro viejo. Es barato.')
  await popup.getByRole('button', { name: 'Close' }).click()

  await word(page, 'barato').click()
  const panel = await page.locator('.popup').boundingBox()
  const caption = await page.locator('.caption .text').boundingBox()
  expect((panel?.y ?? 0) + (panel?.height ?? 0)).toBeLessThan(caption?.y ?? 0)
  await page.getByRole('button', { name: 'Close' }).click()

  await page.getByRole('button', { name: 'Leave full screen' }).click()
  await expect(page.getByLabel('Scroll with the video')).toBeVisible()
})

test('a finger can drag over words too', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'needs a touch screen')
  await putVideo(page, 'serie.webm', clip)
  await begin(page)
  await addVideo(page)
  await ready(page)
  const from = await word(page, 'libro').boundingBox()
  const to = await word(page, 'viejo').boundingBox()
  if (!from || !to) throw new Error('The line is not shown')
  const touch = await page.context().newCDPSession(page)
  const point = (box: typeof from, part: number) => ({
    x: box.x + box.width * part,
    y: box.y + box.height / 2,
  })
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [point(from, 0.2)],
  })
  for (const p of [point(from, 0.5), point(from, 0.9), point(to, 0.3), point(to, 0.6)]) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] })
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page.getByLabel('Translation').getByRole('heading')).toHaveText('libro viejo')
})

test('subtitles can be added to a video later', async ({ page }) => {
  await putVideo(page, 'Mi serie.webm', clip)
  await begin(page)
  await addVideo(page, false)
  await expect(page.getByRole('heading', { name: 'Mi serie' })).toBeVisible()
  await page.getByLabel('Subtitle file').setInputFiles(srt)
  await expect(word(page, 'gato')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Mi serie' })).toBeVisible()
})

test('asks for the video again in a browser that cannot remember files', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { showOpenFilePicker: undefined })
  })
  await begin(page)
  await page.goto('/#/import')
  await page.getByLabel(/Open a file/).setInputFiles(srt)
  const choose = async (button: string) => {
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: button }).click()
    await (await chooser).setFiles('tests/fixtures/clip.webm')
  }
  await choose('Choose a video')
  await page.getByRole('button', { name: 'Add and watch' }).click()
  await ready(page)
  await page.reload()
  await expect(page.getByText(/Choose clip.webm again/)).toBeVisible()
  await choose('Choose the video')
  await ready(page)
})

test('says so when a video cannot be played', async ({ page }) => {
  await putVideo(page, 'broken.mp4', Buffer.from('not a video'))
  await begin(page)
  await addVideo(page)
  await expect(page.getByText(/can't play this video here/)).toBeVisible()
  await expect(word(page, 'gato')).toBeVisible()
})

test('a deleted video lesson comes back with its video', async ({ page }) => {
  await putVideo(page, 'serie.webm', clip)
  await begin(page)
  await addVideo(page)
  await ready(page)
  await page.goto('/#/library')
  await page.getByLabel('Options for serie').click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.getByRole('link', { name: 'serie' }).click()
  await ready(page)
})

test('works from the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones have no keyboard')
  await putVideo(page, 'serie.webm', clip)
  await begin(page)
  await addVideo(page)
  await ready(page)
  await page.keyboard.press('ArrowDown')
  await expect(current(page)).toContainText('El gato')
  await page.keyboard.press('ArrowRight')
  await expect(current(page)).toContainText('Compra')
  await word(page, 'libro').click()
  await page.keyboard.press('3')
  await expect(word(page, 'libro')).toHaveClass(/s3/)
  await page.keyboard.press('Escape')
  await expect(page.locator('.popup')).toHaveCount(0)
  await page.keyboard.press('p')
  await expect.poll(() => paused(page)).toBe(false)
})

test('shows the moment a word was met in when it is reviewed', async ({ page }) => {
  await putVideo(page, 'serie.webm', clip)
  await begin(page)
  await addVideo(page)
  await ready(page)
  await word(page, 'libro').click()
  await page.goto('/#/review')
  await page.getByRole('button', { name: 'Practise ahead' }).click()
  const moment = page.getByLabel('The moment in serie')
  await expect(page.locator('.card h1')).toContainText('libro')
  // It could give the answer away.
  await expect(moment).toBeHidden()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(moment).toBeVisible()
  await page.getByRole('button', { name: 'Hear the sentence' }).click()
  const state = () =>
    moment.evaluate((el: HTMLVideoElement) => ({ time: el.currentTime, paused: el.paused }))
  await expect.poll(async () => (await state()).time).toBeGreaterThan(4.1)
  await expect.poll(state).toMatchObject({ paused: true })
  expect((await state()).time).toBeGreaterThanOrEqual(7)
  expect((await state()).time).toBeLessThan(7.5)
})

test('shows readings above Chinese subtitles, also on the full screen', async ({ page }) => {
  await putVideo(page, 'serie.webm', clip)
  await begin(page, '中文')
  await page.goto('/#/import')
  const text =
    '1\n00:00:00,000 --> 00:00:03,000\n他是学生。\n\n2\n00:00:04,000 --> 00:00:07,000\n我们看书。\n'
  await page
    .getByLabel(/Open a file/)
    .setInputFiles({ ...srt, name: '中文.srt', buffer: Buffer.from(text) })
  await page.getByRole('button', { name: 'Choose a video' }).click()
  await page.getByRole('button', { name: 'Add and watch' }).click()
  await ready(page)
  await expect(page.locator('.lines rt')).toHaveCount(0)
  await page.getByLabel('Readings').selectOption('pinyin')
  await expect(page.locator('.lines .line').first().locator('rt')).toHaveText([
    'tā',
    'shì',
    'xué',
    'shēng',
  ])
  await page.getByRole('button', { name: 'Full screen' }).click()
  await expect(page.locator('.caption rt').first()).toHaveText('tā')
  await page.locator('.caption [data-t]').first().click()
  await expect(page.getByLabel('Meaning')).toBeVisible()
})

test('a slower video keeps its pitch, and its volume can change', async ({ page, isMobile }) => {
  await putVideo(page, 'serie.webm', clip)
  await begin(page)
  await addVideo(page)
  await ready(page)
  await listenIn(page)
  await page.getByLabel('Speed').selectOption('0.7')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => heard(page)).toBeGreaterThan(0)
  await page.waitForTimeout(700)
  expect(Math.abs((await heard(page)) - 440)).toBeLessThan(12)
  // Phones have their own buttons for it.
  if (isMobile) return
  await page.getByLabel('Volume').fill('0')
  await expect.poll(() => heard(page)).toBe(0)
})
