import { expect, test } from '@playwright/test'
import { begin, openStory, word } from './helpers'

test.beforeEach(({ page }) => {
  // Any uncaught error fails the test that caused it.
  page.on('pageerror', (error) => {
    throw error
  })
})

test('saves a word with a meaning and remembers it', async ({ page }) => {
  await begin(page)
  await openStory(page)
  await expect(word(page, 'mercado')).toHaveClass(/new/)
  await word(page, 'mercado').click()
  await page.getByRole('button', { name: 'market', exact: true }).click()
  await expect(page.getByLabel('Meaning')).toHaveValue('market')
  await expect(word(page, 'mercado')).toHaveClass(/s1/)

  await page.reload()
  await expect(word(page, 'mercado')).toHaveClass(/s1/)
  await page.goto('/#/words')
  await expect(page.getByLabel('Meaning of mercado')).toHaveValue('market')
})

test('turning the page marks the rest as known, and undo takes it back', async ({ page }) => {
  await begin(page)
  await openStory(page)
  await word(page, 'mercado').click()
  await page.getByRole('button', { name: 'Just met' }).click()
  await page.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: /I know the other \d+/ }).click()
  await expect(page.getByRole('heading', { name: /library/ })).toBeVisible()
  await expect(page.getByText('No new words')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText(/\d+ new words/)).toBeVisible()
  await expect(page.getByText('Finished')).toBeVisible()

  await page.goto('/#/stats')
  await expect(page.getByText(/^1\d\d of 500 words read/)).toBeVisible()
})

test('makes a phrase from several words', async ({ page }) => {
  await begin(page)
  await openStory(page)
  await word(page, 'libro').click()
  await page.getByRole('button', { name: 'Add next word' }).click()
  await expect(page.locator('.panel h2')).toHaveText('libro viejo')
  await page.getByLabel('Meaning').fill('old book')
  await page.getByLabel('Meaning').press('Enter')
  await expect(page.locator('.phrase')).toHaveText('libro viejo')
  await page.getByRole('button', { name: 'Close' }).click()
  await word(page, 'viejo').click()
  await expect(page.locator('.panel h2')).toHaveText('libro viejo')
  await word(page, 'viejo').click()
  await expect(page.locator('.panel h2')).toHaveText('viejo')
})

test('shows the translation that comes with a starter story', async ({ page }) => {
  await begin(page)
  await openStory(page)
  await word(page, 'mercado').click()
  await page.getByRole('button', { name: 'Translate sentence' }).click()
  await expect(page.getByText('Every Saturday, Clara goes to the market.')).toBeVisible()
})

test('reads text the person pastes, over several pages', async ({ page }) => {
  await begin(page)
  await page.getByRole('link', { name: 'Add something' }).click()
  await page.getByRole('textbox', { name: 'Title' }).fill('Mi texto')
  await page
    .getByRole('textbox', { name: /^Text/ })
    .fill('El gato duerme en la casa grande. '.repeat(60))
  await page.getByRole('button', { name: 'Add and read' }).click()
  await expect(page.getByText('Page 1 of 3')).toBeVisible()
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await expect(page.getByText('Page 2 of 3')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Page 2 of 3')).toBeVisible()
})

test('imports subtitles from a file', async ({ page }) => {
  await begin(page)
  await page.goto('/#/import')
  await page.getByLabel(/Open a file/).setInputFiles({
    name: 'serie.srt',
    mimeType: 'application/x-subrip',
    buffer: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nBuenos días.\n'),
  })
  await expect(page.getByRole('textbox', { name: /^Text/ })).toHaveValue('Buenos días.')
  await page.getByRole('button', { name: 'Add and read' }).click()
  await expect(page.locator('.text')).toHaveText('Buenos días.')
})

test('reviews an imported word list until nothing is due', async ({ page }) => {
  await begin(page)
  await page.goto('/#/words')
  await page.getByLabel('Word list file').setInputFiles({
    name: 'list.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('term,meaning,status\ngato,cat,1\nperro,dog,4\n'),
  })
  await expect(page.getByText('2 words added')).toBeVisible()
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /Review/ })
    .click()
  for (const left of [2, 1]) {
    await expect(page.getByText(`${left} to go`)).toBeVisible()
    await page.getByRole('button', { name: 'Show meaning' }).click()
    await page.getByRole('button', { name: /Knew it/ }).click()
  }
  await expect(page.getByRole('heading', { name: '2 reviewed' })).toBeVisible()
  await page.goto('/#/words')
  await expect(page.getByRole('button', { name: 'Known 1' })).toBeVisible()
})

test('looks a word up in a review when it was saved without a meaning', async ({ page }) => {
  await begin(page)
  await page.goto('/#/words')
  await page.getByLabel('Word list file').setInputFiles({
    name: 'list.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('term,meaning\nmercado,\n'),
  })
  await expect(page.getByText('1 word added')).toBeVisible()
  await page.goto('/#/review')
  // There is nothing to go by for typing it, so it's shown instead.
  await page.getByLabel('How to review').selectOption('type')
  await page.getByRole('button', { name: 'Show meaning' }).click()
  await expect(page.locator('.card-meaning')).toHaveText('No meaning saved yet')
  await page.getByRole('button', { name: 'market', exact: true }).click()
  await expect(page.locator('.card-meaning')).toHaveText('market')
  await page.getByRole('button', { name: /Knew it/ }).click()
  await expect(page.getByRole('heading', { name: '1 reviewed' })).toBeVisible()
})

test('moves everything to another device with a backup', async ({ page, browser }) => {
  await begin(page)
  await openStory(page)
  await word(page, 'mercado').click()
  await page.getByRole('button', { name: 'Getting there' }).click()
  await page.goto('/#/settings')
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save a backup' }).click()
  const path = await (await waiting).path()

  const other = await (await browser.newContext()).newPage()
  await begin(other)
  await other.goto('/#/settings')
  await other.getByLabel('Backup file').setInputFiles(path)
  await expect(other.getByText(/Brought in/)).toBeVisible()
  await other.goto('/#/library')
  await openStory(other)
  await expect(word(other, 'mercado')).toHaveClass(/s3/)
  await other.context().close()
})

test('a deleted lesson can be brought back', async ({ page }) => {
  await begin(page)
  await page.getByLabel('Options for La página doblada').click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Nothing here yet')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('link', { name: 'La página doblada' })).toBeVisible()
})

test('splits Japanese into words', async ({ page }) => {
  await begin(page, '日本語')
  await page.getByRole('link', { name: '折られたページ' }).click()
  await word(page, '市場').click()
  await expect(page.locator('.panel h2')).toHaveText('市場')
})

test('still opens and reads without a connection', async ({ page, context }) => {
  await begin(page)
  await context.setOffline(true)
  await page.unrouteAll()
  await openStory(page)
  await word(page, 'libro').click()
  await expect(page.getByText(/You're offline/)).toBeVisible()
  await page.getByLabel('Meaning').fill('book')
  await page.getByLabel('Meaning').press('Enter')
  await expect(word(page, 'libro')).toHaveClass(/s1/)
})

test('reads the lesson aloud, one sentence at a time, until paused', async ({ page }) => {
  await page.addInitScript(() => {
    const spoken: { text: string; end: () => void }[] = []
    Object.assign(window, { spoken })
    class Utterance {
      onend = () => {}
      constructor(public text: string) {}
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance })
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => [{ lang: 'es-ES' }],
        cancel: () => {},
        speak: (u: Utterance) => spoken.push({ text: u.text, end: () => u.onend() }),
      },
    })
  })
  type Spoken = Window & { spoken: { text: string; end: () => void }[] }
  const said = () => page.evaluate(() => (window as unknown as Spoken).spoken.map((s) => s.text))
  const finish = () => page.evaluate(() => (window as unknown as Spoken).spoken.at(-1)?.end())

  await begin(page)
  await openStory(page)
  await page.getByRole('button', { name: 'Listen' }).click()
  await expect(page.locator('.reading')).toHaveText(/^Todos los sábados/)
  await finish()
  await expect(page.locator('.reading')).toHaveText(/^No necesita nada/)
  await page.getByRole('button', { name: 'Pause' }).click()
  await finish()
  await expect(page.locator('.reading')).toHaveCount(0)
  expect(await said()).toHaveLength(2)
})

/** A silent recording. */
function wav(seconds: number): Buffer {
  const rate = 8000
  const data = Buffer.alloc(rate * seconds, 128)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate, 28)
  head.writeUInt16LE(1, 32)
  head.writeUInt16LE(8, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

test('follows a recording with the subtitles', async ({ page }) => {
  await begin(page)
  await page.goto('/#/import')
  await page.getByLabel(/Open a file/).setInputFiles({
    name: 'serie.srt',
    mimeType: 'application/x-subrip',
    buffer: Buffer.from(
      '1\n00:00:00,000 --> 00:00:04,000\nBuenos días.\n\n2\n00:00:05,000 --> 00:00:09,000\nHasta luego.\n',
    ),
  })
  await page.getByLabel('Audio, if you have it').setInputFiles({
    name: 'serie.wav',
    mimeType: 'audio/wav',
    buffer: wav(10),
  })
  await page.getByRole('button', { name: 'Add and read' }).click()
  await expect(page.getByText('0:00 / 0:10')).toBeAttached()
  await page.getByRole('button', { name: 'Play' }).click()
  await expect(page.locator('.reading')).toHaveText('Buenos días.')
  await page.getByRole('button', { name: 'Forward 5 seconds' }).click()
  await expect(page.locator('.reading')).toHaveText('Hasta luego.')
  await expect(page.getByText('0:07 / 0:10')).toBeAttached()
  await page.goto('/#/stats')
  await expect(page.getByRole('listitem').filter({ hasText: 'Listening' })).toContainText('<1 min')
})

test('works from the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones have no keyboard')
  await begin(page)
  await openStory(page)
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.panel h2')).toHaveText('Todos')
  await page.keyboard.press('k')
  await expect(word(page, 'Todos')).not.toHaveClass(/new/)
  await page.keyboard.press('n')
  await expect(page.locator('.panel h2')).toHaveText('los')
  await page.keyboard.press('Shift+ArrowRight')
  await expect(page.locator('.panel h2')).toHaveText('los sábados')
  await page.keyboard.press('Escape')
  await expect(page.locator('.panel h2')).toHaveText(/new on this page/)
})

test('says on the first start that Dogear is unfinished and where to send feedback', async ({
  page,
}) => {
  await page.goto('/')
  const note = page.getByRole('complementary', { name: 'About this version' })
  await expect(note).toBeInViewport({ ratio: 1 })
  await expect(note).toContainText("isn't the final version")
  await expect(note.getByRole('link', { name: '@' })).toHaveAttribute('href', /^mailto:.+@.+/)

  await begin(page)
  await expect(note).toBeHidden()
  await page.reload()
  await expect(page.getByRole('heading', { name: /library/ })).toBeVisible()
  await expect(note).toBeHidden()

  await page.goto('/#/settings')
  await expect(page.getByRole('link', { name: '@' })).toBeVisible()
})
