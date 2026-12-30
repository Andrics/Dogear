import { expect, type Page, test } from '@playwright/test'
import { begin, choose, savedWord, wav, word } from './helpers'

interface Spoken {
  spoken: { text: string; end: () => void }[]
  played: { from: number; to?: number }[]
}

/** Stands in for the voices of the device, which browsers in tests don't have. */
const withVoice = (page: Page, voices: string[] = ['es-ES']) =>
  page.addInitScript((langs) => {
    const spoken: Spoken['spoken'] = []
    const played: Spoken['played'] = []
    Object.assign(window, { spoken, played })
    class Utterance {
      onend = () => {}
      constructor(public text: string) {}
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance })
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => langs.map((lang) => ({ lang })),
        cancel: () => {},
        speak: (u: Utterance) => spoken.push({ text: u.text, end: () => u.onend() }),
      },
    })
    const listen = (type: string, run: (time: number) => void) =>
      document.addEventListener(type, (e) => run((e.target as HTMLMediaElement).currentTime), true)
    listen('playing', (from) => played.push({ from }))
    listen('pause', (to) => Object.assign(played.at(-1) ?? {}, { to }))
  }, voices)

const said = (page: Page) =>
  page.evaluate(() => (window as unknown as Spoken).spoken.map((s) => s.text))
const played = (page: Page) => page.evaluate(() => (window as unknown as Spoken).played)

async function addWords(page: Page, rows: string[]) {
  await page.goto('/#/words')
  await page.getByLabel('Word list file').setInputFiles({
    name: 'list.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['term,meaning,status', ...rows].join('\n')),
  })
  await expect(page.getByText(/words? added/)).toBeVisible()
  await page.goto('/#/review')
}

const start = (page: Page) =>
  page.getByRole('button', { name: /^(Start reviewing|Review \d+ now)$/ }).click()
const reveal = (page: Page) => page.getByRole('button', { name: 'Show answer' }).click()
const grade = (page: Page, name: RegExp) =>
  page.locator('.grades').getByRole('button', { name }).click()
const heading = (page: Page) => page.locator('.card h1')

test('shows what is ready, and says each word with its answer', async ({ page }) => {
  await withVoice(page)
  await begin(page)
  await addWords(page, ['gato,cat,1', 'perro,dog,3'])
  await expect(page.getByRole('heading', { name: '2 ready to review' })).toBeVisible()
  await expect(page.locator('.deck-fresh dd')).toHaveText('1')
  await expect(page.locator('.deck-learning dd')).toHaveText('1')
  await start(page)
  const first = (await heading(page).innerText()).trim()
  expect(await said(page)).toEqual([])
  // Tapping anywhere on the card turns it.
  await page.locator('.card').click({ position: { x: 20, y: 200 } })
  await expect(page.locator('.card-meaning')).toBeVisible()
  await expect.poll(() => said(page)).toEqual([first])

  await page.getByRole('button', { name: 'Play the sound by itself' }).click()
  await grade(page, /Knew it/)
  await reveal(page)
  await expect(page.locator('.card-meaning')).toBeVisible()
  expect(await said(page)).toHaveLength(1)
  await page.getByRole('button', { name: 'Say it' }).click()
  expect(await said(page)).toHaveLength(2)
})

test('undoes an answer, also after the last one', async ({ page }) => {
  await begin(page)
  await addWords(page, ['gato,cat,4', 'perro,dog,4'])
  await start(page)
  const undo = page.getByRole('button', { name: 'Undo the last answer' })
  await expect(undo).toBeDisabled()
  const first = await heading(page).innerText()
  await reveal(page)
  await grade(page, /Knew it/)
  await expect(heading(page)).not.toHaveText(first)
  await undo.click()
  await expect(heading(page)).toHaveText(first)
  await expect(page.getByText('2 to go')).toBeVisible()
  await reveal(page)
  await grade(page, /Knew it/)
  await reveal(page)
  await grade(page, /Knew it/)
  await expect(page.getByRole('heading', { name: '2 reviewed' })).toBeVisible()
  await undo.click()
  await expect(page.getByText('1 to go')).toBeVisible()
  await page.getByRole('button', { name: 'Stop reviewing' }).click()
  await expect(page.getByRole('heading', { name: '1 reviewed' })).toBeVisible()

  await page.reload()
  await expect(page.getByText('1 review done today.')).toBeVisible()
  await expect(page.getByRole('heading', { name: '1 ready to review' })).toBeVisible()
  await page.goto('/#/words')
  await expect(page.getByLabel('Show')).toContainText('Known (1)')
})

test('brings a missed word back, and lists it at the end', async ({ page }) => {
  await begin(page)
  await addWords(page, ['gato,cat,3', 'perro,dog,3'])
  await start(page)
  const first = (await heading(page).innerText()).trim()
  await reveal(page)
  await grade(page, /Forgot/)
  await expect(page.getByText('2 to go')).toBeVisible()
  for (let i = 0; i < 2; i++) {
    await reveal(page)
    await grade(page, /Knew it/)
  }
  await expect(page.getByText('You knew 1 of them right away.')).toBeVisible()
  await expect(page.locator('.missed li')).toHaveCount(1)
  await expect(page.locator('.missed li')).toContainText(first)
  // Nothing is due, but the same words can be gone over anyway.
  await page.getByRole('button', { name: 'Practise ahead' }).click()
  await expect(page.getByText('2 to go')).toBeVisible()
})

test('asks by ear, and shows the word when there is no voice for it', async ({ page }) => {
  await withVoice(page)
  await begin(page)
  await addWords(page, ['gato,cat,1'])
  await page.getByLabel('How to review').selectOption('listen')
  await start(page)
  await expect.poll(() => said(page)).toEqual(['gato'])
  await expect(page.locator('.card')).not.toContainText('gato')
  await page.getByRole('button', { name: 'Play again' }).click()
  await expect.poll(() => said(page)).toEqual(['gato', 'gato'])
  await reveal(page)
  await expect(heading(page)).toContainText('gato')

  await withVoice(page, ['fr-FR'])
  await page.reload()
  await start(page)
  await expect(page.getByText(/There is no Spanish voice on this device/)).toBeVisible()
  await expect(heading(page)).toContainText('gato')
  await expect(page.locator('.card-meaning')).toBeHidden()
})

test('says only once that there is no voice', async ({ page }) => {
  await withVoice(page, ['fr-FR'])
  await begin(page)
  await addWords(page, ['gato,cat,1', 'perro,dog,1'])
  await start(page)
  const warning = page.getByText(/There is no Spanish voice on this device/)
  await reveal(page)
  await expect(warning).toBeVisible()
  await expect(warning).toBeHidden({ timeout: 8000 })
  await grade(page, /Knew it/)
  await reveal(page)
  await expect(page.locator('.card-meaning')).toBeVisible()
  await expect(warning).toBeHidden()
  await page.getByRole('button', { name: 'Say it' }).click()
  await expect(warning).toBeVisible()
})

test('suggests an answer from what was typed', async ({ page }) => {
  await begin(page)
  await addWords(page, ['árbol,tree,2'])
  await page.getByLabel('How to review').selectOption('type')
  await start(page)
  const input = page.getByLabel('The missing word')
  await expect(input).toBeFocused()
  await input.fill('casa')
  await page.getByRole('button', { name: 'Check' }).click()
  await expect(page.getByText('You wrote “casa”')).toBeVisible()
  await expect(page.locator('.grades .primary')).toContainText('Forgot')
  await grade(page, /Forgot/)
  await expect(input).toHaveValue('')
  await input.fill('arbol')
  await input.press('Enter')
  await expect(page.getByText('Almost. You wrote “arbol”')).toBeVisible()
  await expect(page.locator('.grades .primary')).toContainText('Knew it')

  await page.getByRole('button', { name: 'Stop reviewing' }).click()
  await page.reload()
  await page.getByLabel('Show Hard and Easy').check()
  await page.getByRole('button', { name: /^(Start reviewing|Practise ahead)$/ }).click()
  await input.fill('arbol')
  await input.press('Enter')
  await expect(page.locator('.grades .primary')).toContainText('Hard')
})

test('edits a card in the middle of a review', async ({ page }) => {
  await begin(page)
  await addWords(page, ['gato,dog,1', 'perro,dog,1'])
  await start(page)
  const first = (await heading(page).innerText()).trim()
  const edit = page.getByRole('button', { name: 'Edit this card' })
  await expect(edit).toBeDisabled()
  await reveal(page)
  await edit.click()
  const details = page.getByRole('complementary', { name: `Details of ${first}` })
  await details.getByLabel('Note').fill('It purrs')
  await details.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('.card')).toContainText('It purrs')
  // Still the same card, with its answer.
  await expect(page.getByText('2 to go')).toBeVisible()
  await edit.click()
  await details.getByRole('button', { name: 'Known', exact: true }).click()
  await details.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByText('1 to go')).toBeVisible()
  await expect(page.locator('.card-meaning')).toBeHidden()

  await reveal(page)
  await edit.click()
  await page.getByRole('button', { name: 'Remove word' }).click()
  await expect(page.getByRole('heading', { name: 'Nothing to review' })).toBeVisible()
  await page.goto('/#/words')
  await page.getByLabel('Show').selectOption('all')
  await expect(savedWord(page, first)).toBeVisible()
  await expect(page.locator('.word-list li')).toHaveCount(1)
})

test('plays the original recording of a sentence, and only that part of it', async ({ page }) => {
  await withVoice(page)
  await begin(page)
  await page.goto('/#/import')
  await page.getByLabel(/Open a file/).setInputFiles({
    name: 'serie.srt',
    mimeType: 'application/x-subrip',
    buffer: Buffer.from(
      '1\n00:00:00,000 --> 00:00:02,000\nBuenos días.\n\n2\n00:00:05,000 --> 00:00:06,000\nEl gato duerme.\n',
    ),
  })
  await choose(page, 'Choose audio', {
    name: 'serie.wav',
    mimeType: 'audio/wav',
    buffer: wav(10),
  })
  await page.getByRole('button', { name: 'Add and read' }).click()
  await word(page, 'gato').click()
  await page.getByLabel('Meaning').fill('cat')
  await page.getByLabel('Meaning').press('Enter')
  await page.goto('/#/review')
  // Saved just now, so it isn't due yet.
  await page.getByRole('button', { name: 'Practise ahead' }).click()
  await reveal(page)
  await expect(page.getByText('From serie')).toBeVisible()
  expect(await said(page)).toEqual(['gato'])
  await page.getByRole('button', { name: 'Hear the sentence' }).click()
  await expect.poll(async () => (await played(page))[0]?.to).toBeGreaterThan(5.9)
  const [clip, ...others] = await played(page)
  expect(others).toEqual([])
  expect(clip?.from).toBeGreaterThanOrEqual(5)
  expect(clip?.from).toBeLessThan(5.5)
  expect(clip?.to).toBeLessThan(6.5)
  // The voice of the device isn't needed for it.
  expect(await said(page)).toEqual(['gato'])
})

test('reviews from the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones have no keyboard')
  await withVoice(page)
  await begin(page)
  await addWords(page, ['gato,cat,3', 'perro,dog,3'])
  await start(page)
  await page.keyboard.press('3')
  await expect(page.getByText('2 to go')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.locator('.card-meaning')).toBeVisible()
  await page.keyboard.press('s')
  await expect.poll(() => said(page)).toHaveLength(2)
  await page.keyboard.press('Space')
  await expect(page.getByText('1 to go')).toBeVisible()
  await page.keyboard.press('z')
  await expect(page.getByText('2 to go')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('.grades button')).toHaveText([/^Forgot\s*10 min$/, /^Knew it/])
  await page.keyboard.press('1')
  await expect(page.getByText('2 to go')).toBeVisible()
  await page.keyboard.press('Space')
  await page.keyboard.press('2')
  await expect(page.getByText('1 to go')).toBeVisible()

  // With all four, 2 is Hard, and 4 is Easy.
  await page.getByRole('button', { name: 'Stop reviewing' }).click()
  await page.reload()
  await page.getByLabel('Show Hard and Easy').check()
  await page.getByRole('button', { name: /^(Start reviewing|Practise ahead)$/ }).click()
  await page.keyboard.press('Space')
  await expect(page.locator('.grades button')).toHaveText([/^Forgot/, /^Hard/, /^Knew it/, /^Easy/])
  await page.keyboard.press('4')
  await expect(page.locator('.card-meaning')).toBeHidden()
})

test('keeps the answers in view on a phone, whatever is on the card', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'computers have the room')
  await begin(page)
  await addWords(page, [`gato,${'a small animal that likes to sleep '.repeat(40)},1`])
  await page.getByLabel('Show Hard and Easy').check()
  await start(page)
  await expect(page.getByRole('navigation')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Show answer' })).toBeInViewport({ ratio: 1 })
  await reveal(page)
  for (const name of [/Forgot/, /Hard/, /Knew it/, /Easy/]) {
    await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
  }
})
