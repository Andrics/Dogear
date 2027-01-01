import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { begin, choose, wav } from './helpers'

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
        .getByLabel(/^(Video|Recording)$/)
        .evaluate((el: HTMLVideoElement) => el.seeking || el.currentTime),
    )
    .toBeCloseTo(to, 1)
}
const save = async (page: Page) => {
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Save as a file' }).click()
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
  await page.getByRole('button', { name: 'Ends now' }).click()
  await seek(page, 5)
  await tap(page).click()
  await expect(page.getByText('2 of 3 timed')).toBeVisible()

  // Leaving and coming back goes on with the line that is left.
  await page.getByRole('link', { name: 'Back to the lesson' }).click()
  await expect(page.getByRole('button', { name: 'Play from 0:05' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Play from/ })).toHaveCount(2)
  await page.getByRole('link', { name: 'Edit subtitles' }).click()
  await expect(page.locator('.next-line')).toHaveText('Vuelve a casa.')
  await seek(page, 8)
  await tap(page).click()
  await expect(page.getByText(/Every line is timed/)).toBeVisible()

  await expect(page.getByRole('link', { name: 'Done' })).toBeVisible()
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
  await page.keyboard.press('Enter')
  await seek(page, 6)
  await page.getByRole('button', { name: 'Add a line' }).click()
  await page.getByLabel('Text of the line').fill('Adiós.')
  await page.keyboard.press('Enter')
  await expect(lines(page)).toHaveCount(2)

  await lines(page).first().getByRole('button').first().click()
  await page.getByRole('button', { name: 'Start a little later' }).click()
  await expect(page.locator('output').first()).toHaveText('0:02.1')
  const text = page.getByLabel('Text of the line')
  await text.press('Home')
  for (let i = 0; i < 4; i++) await text.press('ArrowRight')
  const more = page.getByRole('button', { name: 'More for this line' })
  await more.click()
  await page.getByRole('button', { name: 'Split in two' }).click()
  await expect(lines(page)).toHaveCount(3)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(lines(page)).toHaveCount(2)

  await text.press('Enter')
  await seek(page, 3)
  await more.click()
  await page.getByRole('button', { name: 'Move all lines' }).click()
  await expect(lines(page).nth(1)).toContainText('0:06.9')

  await page.getByRole('link', { name: 'Back to the lesson' }).click()
  await expect(page.locator('.transcript')).toContainText('Hola amigo.')
  await expect(page.getByRole('button', { name: 'Play from 0:03' })).toBeVisible()
})

const audio = { name: 'charla.wav', mimeType: 'audio/wav', buffer: wav(12) }

test('makes subtitles for a recording, found from the library', async ({ page }) => {
  await begin(page)
  await page.getByRole('link', { name: 'Make subtitles' }).click()
  await expect(page.getByRole('button', { name: 'Start' })).toBeDisabled()
  await choose(page, 'Choose audio', audio)
  await expect(page.getByText('charla.wav')).toBeVisible()
  await page.getByLabel(/What is said/).fill('Buenos días. Hasta luego.')
  await page.getByRole('button', { name: 'Start' }).click()

  await expect(page.locator('.next-line')).toHaveText('Buenos días.')
  await tap(page).click()
  await seek(page, 5)
  await tap(page).click()
  await expect(page.getByText('2 of 2 timed')).toBeVisible()
  const { name, text } = await save(page)
  expect(name).toBe('charla.es.srt')
  expect(text).toContain('00:00:00,000 --> 00:00:05,000\nBuenos días.')

  // The reader follows the recording with them.
  await page.getByRole('link', { name: 'Back to the lesson' }).click()
  await page.getByRole('button', { name: 'Listen' }).click()
  await page.getByRole('button', { name: 'Forward 5 seconds' }).click()
  await expect(page.locator('.reading')).toHaveText('Hasta luego.')
  await page.getByRole('button', { name: 'Reader options' }).click()
  await page.getByRole('link', { name: 'Edit subtitles' }).click()
  await expect(lines(page)).toHaveCount(2)

  await page.goto('/#/subtitles')
  await page.getByRole('link', { name: 'charla' }).click()
  await expect(lines(page)).toHaveCount(2)
})

test('adds a recording without text, and types its lines', async ({ page }) => {
  await begin(page)
  await page.goto('/#/import')
  await choose(page, 'Choose audio', audio)
  await expect(page.getByRole('button', { name: 'Add and read' })).toBeHidden()
  await page.getByRole('button', { name: 'Add and make subtitles' }).click()
  // Leaving before there is any text leads to the library, not to an empty lesson.
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await expect(page.getByRole('heading', { name: /library/ })).toBeVisible()
  // From there it opens where its text can be made, not as a video that is missing.
  await page.getByRole('link', { name: 'charla' }).click()
  await expect(page.getByRole('heading', { name: 'Subtitles', exact: true })).toBeVisible()
  // The lesson itself has a way out too.
  await page.goto(page.url().replace('subtitles', 'read'))
  await expect(page.getByText('This lesson has no text yet')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Library', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Make subtitles' }).click()
  await seek(page, 2)
  await page.getByRole('button', { name: 'Add a line' }).click()
  await page.getByLabel('Text of the line').fill('Hola amigo.')
  await page.getByRole('link', { name: 'Back to the lesson' }).click()
  await expect(page.locator('.text')).toContainText('Hola amigo.')
})

test('offers the subtitle maker when adding something, but not when editing', async ({ page }) => {
  await begin(page)
  await page.getByRole('link', { name: 'Add something' }).click()
  await page.getByRole('link', { name: /^Make subtitles/ }).click()
  await expect(page.getByRole('heading', { name: 'Make subtitles' })).toBeVisible()
  await page.goto('/#/library')
  await page.getByLabel('Options for La página doblada').click()
  await page.getByRole('button', { name: 'Edit or replace' }).click()
  await expect(page.getByRole('heading', { name: 'Edit lesson' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Make subtitles/ })).toBeHidden()
})

test('says more about a recording that can not be played, and takes another', async ({ page }) => {
  await begin(page)
  await page.goto('/#/library')
  await page.getByRole('link', { name: 'Make subtitles' }).click()
  const broken = { name: 'rota.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(3000, 7) }
  await choose(page, 'Choose audio', broken)
  await page.getByRole('button', { name: 'Start' }).click()
  await expect(page.getByText("Dogear can't play this recording here.")).toBeVisible()
  await page.getByText('Details').click()
  await expect(page.locator('.missing code')).toContainText(/audio\/mpeg, .*, 4 /)
  await choose(page, 'Choose audio', audio)
  await expect(page.getByText('/ 0:12')).toBeVisible()
  await expect(page.getByText("Dogear can't play this recording here.")).toHaveCount(0)
})

test('asks for audio or a video when a lesson has neither', async ({ page }) => {
  await begin(page)
  await page.getByLabel('Options for La página doblada').click()
  await page.getByRole('button', { name: 'Make subtitles' }).click()
  await expect(lines(page)).not.toHaveCount(0)
  await expect(tap(page)).toBeHidden()
  await choose(page, 'Choose audio', {
    name: 'rota.mp3',
    mimeType: 'audio/mpeg',
    buffer: Buffer.from('not audio'),
  })
  await expect(page.getByText(/can't play this recording/)).toBeVisible()
  await choose(page, 'Choose audio', audio)
  await expect(page.getByText('/ 0:12')).toBeVisible()
  await expect(tap(page)).toBeEnabled()
})

test('keeps every tool for a line behind one button', async ({ page }) => {
  await addVideo(page, 'Uno. Dos. Tres.')
  await page.getByRole('link', { name: 'Time it' }).click()
  await expect(page.getByRole('button', { name: 'Ends now' })).toBeHidden()
  const pick = (line: number) => lines(page).nth(line).getByRole('button').first().click()
  const tool = async (name: string) => {
    await page.getByRole('button', { name: 'More for this line' }).click()
    await page.getByRole('button', { name }).click()
  }
  await seek(page, 2)
  await pick(1)
  // Timing the next line would be confusing while this one is being changed.
  await expect(tap(page)).toBeHidden()
  await tool('Start here')
  await expect(page.locator('output')).toHaveText(['0:02.0', '0:03.5'])
  await seek(page, 5)
  await tool('End here')
  await expect(page.locator('output')).toHaveText(['0:02.0', '0:05.0'])
  await page.getByRole('button', { name: 'Play this line' }).click()
  await page.getByRole('button', { name: 'Pause' }).click()
  await pick(1)
  await expect(tap(page)).toBeVisible()

  await pick(0)
  await tool('Join with the next line')
  await expect(lines(page)).toHaveCount(2)
  await expect(page.getByLabel('Text of the line')).toHaveValue('Uno. Dos.')
  await pick(1)
  await tool('Delete')
  await expect(lines(page)).toHaveCount(1)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(lines(page)).toHaveCount(2)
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
