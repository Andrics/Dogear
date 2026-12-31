import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { addPicture, begin, choose, STORY, wav, word } from './helpers'

const clip = 'tests/fixtures/clip.webm'
const srt = (...lines: string[]) =>
  lines.map((l, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i + 1},000\n${l}\n`).join('\n')

async function options(page: Page) {
  await page.goto('/#/library')
  await page.getByLabel('Options for Cuento').click()
}
async function edit(page: Page) {
  await options(page)
  await page.getByRole('button', { name: 'Edit or replace text' }).click()
  await expect(page.getByRole('heading', { name: 'Edit lesson' })).toBeVisible()
}
const textField = (page: Page) => page.getByRole('textbox', { name: /^Text/ })
const openFile = (page: Page, name: string, content: string) =>
  page
    .getByLabel(/Replace the text with a file/)
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) })
const saveIt = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click()

/** A lesson with subtitles and audio. */
async function lesson(page: Page) {
  await page.addInitScript(() => Object.assign(window, { showOpenFilePicker: undefined }))
  await begin(page)
  await page.goto('/#/import')
  await page.getByLabel(/Open a file/).setInputFiles({
    name: 'Cuento.srt',
    mimeType: 'text/plain',
    buffer: Buffer.from(srt('El gato duerme.', 'El perro come.', 'Todos cantan.')),
  })
  await choose(page, 'Choose audio', { name: 'viejo.wav', mimeType: 'audio/wav', buffer: wav(4) })
  await page.getByRole('button', { name: 'Add and read' }).click()
  await expect(page.locator('.text')).toContainText('El gato duerme.')
}

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => {
    throw error
  })
})

test('replaces a text and keeps the words, and undoes it', async ({ page }, info) => {
  await lesson(page)
  await word(page, 'gato').click()
  await page.getByLabel('Meaning').fill('cat')
  await page.getByLabel('Meaning').press('Enter')

  await edit(page)
  await openFile(page, 'nuevo.txt', 'La lluvia cae sobre el gato.')
  await expect(textField(page)).toHaveValue('La lluvia cae sobre el gato.')
  await expect(page.getByText(/This is a different text/)).toBeVisible()
  await expect(page.getByText(/subtitle timing goes away too/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('replace.png'), fullPage: true })
  await saveIt(page)
  await expect(page.getByText('Lesson changed')).toBeVisible()
  await page.getByRole('link', { name: 'Cuento' }).click()
  await expect(page.locator('.text')).toContainText('La lluvia cae')
  await expect(word(page, 'gato')).toHaveClass(/s1/)

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.text')).toContainText('El perro come.')
  await expect(word(page, 'gato')).toHaveClass(/s1/)
  await expect(page.getByLabel('Edit subtitles')).toBeVisible()
})

test('saves the audio as a file', async ({ page }) => {
  await lesson(page)
  await page.goto('/#/library')
  await page.getByLabel('Options for Cuento').click()
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save audio as a file' }).click()
  const file = await waiting
  expect(file.suggestedFilename()).toBe('Cuento.wav')
  expect(readFileSync(await file.path()).equals(wav(4))).toBe(true)
  // A lesson without audio has nothing to save.
  await page.getByLabel('Options for La página doblada').click()
  await expect(page.getByRole('button', { name: 'Add audio' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save audio as a file' })).toHaveCount(0)
})

test('replaces the audio and keeps the timing, or not', async ({ page }, info) => {
  await lesson(page)
  await options(page)
  await page.getByRole('button', { name: 'Replace audio' }).click()
  await expect(page.getByText('viejo.wav')).toBeVisible()
  const keep = page.getByLabel(/Keep the subtitle timing/)
  await expect(keep).toHaveCount(0)
  await choose(page, 'Replace the audio', {
    name: 'nuevo.wav',
    mimeType: 'audio/wav',
    buffer: wav(1),
  })
  await expect(keep).toBeChecked()
  await expect(page.getByText(/nuevo.wav ends before the last line does/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('audio.png'), fullPage: true })
  await saveIt(page)
  await page.getByRole('link', { name: 'Cuento' }).click()
  // A phone has no room for it, so it's only there.
  await expect(page.getByText('/ 0:01')).toBeAttached()
  await expect(page.getByLabel('Edit subtitles')).toBeVisible()

  await edit(page)
  await choose(page, 'Replace the audio', {
    name: 'otro.wav',
    mimeType: 'audio/wav',
    buffer: wav(2),
  })
  await keep.uncheck()
  await saveIt(page)
  await page.getByRole('link', { name: 'Cuento' }).click()
  // A phone has no room for it, so it's only there.
  await expect(page.getByText('/ 0:02')).toBeAttached()
  await expect(page.locator('.text')).toContainText('El gato duerme.')
  await expect(page.getByLabel('Make subtitles')).toBeVisible()
})

test('replaces a video together with its subtitles', async ({ page }) => {
  await lesson(page)
  await options(page)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add video' }).click()
  await (await chooser).setFiles(clip)
  await expect(page.getByLabel('Video', { exact: true })).toBeVisible()

  await options(page)
  await page.getByRole('button', { name: 'Replace video' }).click()
  await expect(page.getByText('clip.webm')).toBeVisible()
  await choose(page, 'Replace the video', {
    name: 'mejor.webm',
    mimeType: 'video/webm',
    buffer: readFileSync(clip),
  })
  await openFile(page, 'nuevo.srt', srt('Una línea.', 'Otra línea.'))
  await expect(page.getByLabel(/Keep the subtitle timing/)).toHaveCount(0)
  await saveIt(page)
  await page.getByRole('link', { name: 'Cuento' }).click()
  await expect(page.getByLabel('Video', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Play from/ })).toHaveCount(2)
  await edit(page)
  await expect(page.getByText('mejor.webm')).toBeVisible()
})

test('shows a text that was replaced in another tab right away', async ({ page, context }) => {
  await lesson(page)
  const other = await context.newPage()
  await other.goto('/')
  await edit(other)
  await textField(other).fill('La lluvia cae.')
  await saveIt(other)
  await expect(other.getByText('Lesson changed')).toBeVisible()
  await expect(page.locator('.text')).toContainText('La lluvia cae.')
})

test('keeps both texts when a lesson was changed while it was being edited', async ({
  page,
  context,
}) => {
  await lesson(page)
  await edit(page)
  const other = await context.newPage()
  await other.goto('/')
  await edit(other)
  await textField(other).fill('La lluvia cae.')
  await saveIt(other)
  await expect(other.getByText('Lesson changed')).toBeVisible()

  await textField(page).fill('El sol sale.')
  await saveIt(page)
  await expect(page.getByText(/That version is now a lesson of its own/)).toBeVisible()
  await page.getByRole('link', { name: 'Cuento (other version)' }).click()
  await expect(page.locator('.text')).toContainText('La lluvia cae.')
  await page.goto('/#/library')
  await page.getByRole('link', { name: 'Cuento', exact: true }).click()
  await expect(page.locator('.text')).toContainText('El sol sale.')
})

test('keeps the picture of a lesson whose audio and video are replaced', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { showOpenFilePicker: undefined }))
  await begin(page)
  await addPicture(page)
  const picture = page.locator('.lesson', { hasText: STORY }).locator('.thumb img')
  await expect(picture).toBeVisible()
  for (const [audio, video] of [
    ['Choose audio', 'Choose a video'],
    ['Replace the audio', 'Replace the video'],
  ] as const) {
    await page.getByLabel(`Options for ${STORY}`).click()
    await page.getByRole('button', { name: 'Edit or replace text' }).click()
    await choose(page, audio, { name: 'a.wav', mimeType: 'audio/wav', buffer: wav(1) })
    await choose(page, video, {
      name: 'v.webm',
      mimeType: 'video/webm',
      buffer: readFileSync(clip),
    })
    await saveIt(page)
    await expect(page.getByText(/with video/)).toBeVisible()
    await expect(picture).toBeVisible()
  }
})
