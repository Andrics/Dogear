import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { begin } from './helpers'

const lines = (page: Page) => page.locator('.maker-lines .line')
const tap = (page: Page) => page.getByRole('button', { name: 'This line starts now' })
const seek = async (page: Page, to: number) => {
  // The page that is being left has a player with the same length too.
  await expect(page.getByRole('heading', { name: 'Subtitles', exact: true })).toBeVisible()
  await expect(page.getByText('/ 0:12')).toBeVisible()
  await page.getByLabel('Position').fill(String(to))
  await expect
    .poll(() =>
      page
        .getByLabel('Video', { exact: true })
        .evaluate((el: HTMLVideoElement) => el.seeking || el.currentTime),
    )
    .toBeCloseTo(to, 1)
}
const save = async (page: Page) => {
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save as file' }).click()
  const file = await waiting
  return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') }
}

async function addVideo(page: Page, text: string) {
  await page.addInitScript(() => Object.assign(window, { showOpenFilePicker: undefined }))
  await begin(page)
  await page.goto('/#/import')
  if (text) await page.getByRole('textbox', { name: /^Text/ }).fill(text)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose a video' }).click()
  await (await chooser).setFiles('tests/fixtures/clip.webm')
  await page.getByRole('button', { name: 'Add and watch' }).click()
}

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => {
    throw error
  })
})

test('times a pasted text by tapping along, and saves it as a file', async ({ page }) => {
  await addVideo(page, 'El gato va al mercado. Compra un libro.\nVuelve a casa.')
  await page.getByRole('link', { name: 'Time it' }).click()
  await expect(lines(page)).toHaveCount(3)
  await expect(page.locator('.next-line')).toHaveText('El gato va al mercado.')
  await seek(page, 1)
  await tap(page).click()
  await expect(page.locator('.next-line')).toHaveText('Compra un libro.')
  await seek(page, 3)
  await page.getByRole('button', { name: 'Line before ends now' }).click()
  await seek(page, 5)
  await tap(page).click()
  await expect(page.getByText('2 of 3 timed')).toBeVisible()

  // Leaving and coming back goes on with the line that is left.
  await page.getByRole('link', { name: 'Done' }).click()
  await expect(page.getByRole('button', { name: 'Play from 0:05' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Play from/ })).toHaveCount(2)
  await page.getByRole('link', { name: 'Edit subtitles' }).click()
  await expect(page.locator('.next-line')).toHaveText('Vuelve a casa.')
  await seek(page, 8)
  await tap(page).click()
  await expect(page.getByText(/Every line is timed/)).toBeVisible()

  const { name, text } = await save(page)
  expect(name).toBe('clip.es.srt')
  expect(text).toBe(
    `1
00:00:01,000 --> 00:00:03,000
El gato va al mercado.

2
00:00:05,000 --> 00:00:08,000
Compra un libro.

3
00:00:08,000 --> 00:00:09,500
Vuelve a casa.
`,
  )
})

test('makes subtitles from nothing, and changes them', async ({ page }) => {
  await addVideo(page, '')
  await page.getByRole('link', { name: 'Make subtitles' }).click()
  await seek(page, 2)
  await page.getByRole('button', { name: 'Add a line' }).click()
  await page.getByLabel('Text of the line').fill('Hola amigo.')
  await seek(page, 6)
  await page.getByRole('button', { name: 'Add a line' }).click()
  await page.getByLabel('Text of the line').fill('Adiós.')
  await expect(lines(page)).toHaveCount(2)

  await lines(page).first().getByRole('button').first().click()
  await page.getByRole('button', { name: 'Start a little later' }).click()
  await expect(page.locator('output').first()).toHaveText('0:02.1')
  const text = page.getByLabel('Text of the line')
  await text.press('Home')
  for (let i = 0; i < 4; i++) await text.press('ArrowRight')
  await page.getByRole('button', { name: 'Split at the cursor' }).click()
  await expect(lines(page)).toHaveCount(3)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(lines(page)).toHaveCount(2)

  await seek(page, 3)
  await page.getByRole('button', { name: /move all lines along/ }).click()
  await expect(lines(page).nth(1)).toContainText('0:06.9')

  await page.getByRole('link', { name: 'Done' }).click()
  await expect(page.locator('.transcript')).toContainText('Hola amigo.')
  await expect(page.getByRole('button', { name: 'Play from 0:03' })).toBeVisible()
})

test('works from the keyboard while the video plays', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones have no keyboard')
  await addVideo(page, 'Uno. Dos. Tres.')
  await page.getByRole('link', { name: 'Time it' }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.waitForTimeout(700)
  // The play button still has the focus, and must not react to the space bar as well.
  await page.keyboard.press('Space')
  await page.waitForTimeout(600)
  await page.keyboard.press('Space')
  await expect(page.getByText('2 of 3 timed')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.keyboard.press('p')
  await page.keyboard.press('Control+z')
  await expect(page.getByText('1 of 3 timed')).toBeVisible()
})
