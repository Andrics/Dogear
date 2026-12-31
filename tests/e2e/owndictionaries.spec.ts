import { expect, type Page, test } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'
import { KLEINES_BZ2, KLEINES_XZ } from '../fixtures/kleines'
import { begin, choose, openStory, storedSettings, word } from './helpers'

const list = (name: string, ...rows: string[]) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(rows.join('\n')),
})
const archive = (name: string, buffer: Buffer) => ({
  name,
  mimeType: 'application/octet-stream',
  buffer,
})

const yomitan = (title: string, terms: unknown[], pages = 1) =>
  Buffer.from(
    zipSync({
      'index.json': strToU8(
        JSON.stringify({ title, format: 3, revision: '1', sourceLanguage: 'ja' }),
      ),
      ...Object.fromEntries(
        Array.from({ length: pages }, (_, n) => [
          `term_bank_${n + 1}.json`,
          strToU8(JSON.stringify(terms)),
        ]),
      ),
    }),
  )

const settings = async (page: Page) => {
  await page.goto('/#/settings')
  const section = page.getByRole('region', { name: 'Dictionaries' })
  await expect(section.getByRole('button', { name: 'Add from files' })).toBeVisible()
  return section
}

const definitions = (page: Page) => page.getByRole('region', { name: 'Dictionary' })

const open = async (page: Page, text: string) => {
  await page.goto('/#/library')
  await openStory(page)
  await word(page, text).click()
  return definitions(page)
}

test('adds dictionaries from files, and shows them in the chosen order', async ({
  page,
  context,
}) => {
  await begin(page)
  const missing = page.getByRole('complementary', { name: 'What is missing for Spanish' })
  await expect(missing).toContainText('No Spanish dictionary')

  const section = await settings(page)
  await choose(page, 'Add from files', [
    list('First.txt', 'mercado\tone\ttwo\tthree\tfour\tfive\tsix\tseven'),
    list('Second.tsv', 'mercado\t<img src=x onerror=alert(1)>place to buy'),
  ])
  await expect(page.getByText('Added "Second" for Spanish')).toBeVisible()
  await expect(section.getByRole('listitem').filter({ hasText: 'First' })).toContainText('1 word,')
  await page.goto('/#/library')
  await expect(page.getByRole('heading', { name: 'Spanish library' })).toBeVisible()
  await expect(missing.getByText('No Spanish dictionary')).toHaveCount(0)

  // It works offline, and the names say where each meaning is from.
  await context.setOffline(true)
  let panel = await open(page, 'mercado')
  const names = panel.locator('.dictionary-name')
  await expect(names).toHaveText(['First', 'Second'])
  await expect(panel.getByRole('button', { name: 'place to buy' })).toBeVisible()
  await expect(panel.locator('img')).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'six' })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Show 2 more' }).click()
  await panel.getByRole('button', { name: 'seven' }).click()
  await expect(page.getByLabel('Meaning')).toHaveValue('seven')
  await expect(panel.getByRole('button', { name: /Download/ })).toHaveCount(0)
  await context.setOffline(false)

  await settings(page)
  await section.getByRole('button', { name: 'Show Second before First' }).click()
  await expect(section.getByRole('button', { name: 'Show First before Second' })).toBeVisible()
  await expect.poll(async () => (await storedSettings(page)).dictionaryOrder).toHaveLength(2)
  await page.reload()
  await expect(section.getByRole('button', { name: 'Show First before Second' })).toBeVisible()
  panel = await open(page, 'mercado')
  await expect(names).toHaveText(['Second', 'First'])

  // Without them, the word is looked up online again.
  await settings(page)
  await section.getByRole('button', { name: 'Remove First' }).click()
  await section.getByRole('button', { name: 'Remove Second' }).click()
  await expect(section.getByRole('button', { name: /^Remove/ })).toHaveCount(0)
  panel = await open(page, 'mercado')
  await expect(panel.getByRole('button', { name: 'market', exact: true })).toBeVisible()
})

test('a newer copy takes the place of the older one', async ({ page }) => {
  await begin(page)
  const section = await settings(page)
  await choose(page, 'Add from files', list('Mine [2026-01-01].txt', 'mercado\told meaning'))
  await expect(section.getByText('1 word,')).toBeVisible()
  await choose(
    page,
    'Add from files',
    list('Mine [2026-02-01].txt', 'mercado\tnew meaning', 'pan\tbread'),
  )
  await expect(section.getByText('2 words')).toBeVisible()
  await expect(section.getByRole('button', { name: /^Remove Mine/ })).toHaveCount(1)
  const panel = await open(page, 'mercado')
  await expect(panel.getByRole('button', { name: 'new meaning' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'old meaning' })).toHaveCount(0)
})

test('opens StarDict archives for the language that was chosen', async ({ page }) => {
  await begin(page)
  const section = await settings(page)
  await section.getByLabel('Language of the dictionary').selectOption('de')
  for (const [name, data] of [
    ['kleines.tar.xz', KLEINES_XZ],
    ['kleines.tar.bz2', KLEINES_BZ2],
  ] as const) {
    await choose(page, 'Add from files', archive(name, Buffer.from(data, 'base64')))
    await expect(page.getByText('Added "Kleines Wörterbuch" for German')).toBeVisible()
    await expect(section.getByText('German, 3 words')).toBeVisible()
    await section.getByRole('button', { name: 'Remove Kleines Wörterbuch' }).click()
    await expect(section.getByText('German, 3 words')).toHaveCount(0)
  }
})

test('knows the language of a Yomitan dictionary, and finds bent words in it', async ({ page }) => {
  await begin(page, '日本語')
  await settings(page)
  await page.getByLabel('Language of the dictionary').selectOption('es')
  const data = yomitan('Kotoba', [['食べる', 'たべる', '', 'v1', 0, ['to eat'], 0, '']])
  await choose(page, 'Add from files', archive('kotoba.zip', data))
  await expect(page.getByText('Added "Kotoba" for Japanese')).toBeVisible()

  await page.goto('/#/import')
  await page.getByRole('textbox', { name: 'Title' }).fill('ご飯')
  await page.getByRole('textbox', { name: /^Text/ }).fill('私は寿司を食べました。')
  await page.getByRole('button', { name: 'Add and read' }).click()
  await word(page, '食').click()
  await expect(definitions(page).getByRole('heading', { name: '食べる たべる' })).toBeVisible()
  await expect(definitions(page).getByRole('button', { name: 'to eat' })).toBeVisible()
})

test('says what is wrong with a file, and keeps nothing of it', async ({ page }) => {
  await begin(page)
  const section = await settings(page)
  await choose(page, 'Add from files', archive('book.mdx', Buffer.from('nothing')))
  await expect(page.getByText('"book.mdx" is no dictionary that Dogear can read.')).toBeVisible()
  const whole = yomitan('Half', [['犬', '', '', '', 0, ['dog'], 0, '']])
  await choose(page, 'Add from files', archive('half.zip', whole.subarray(0, whole.length - 40)))
  await expect(page.getByText('This file is damaged.')).toBeVisible()
  await expect(section.getByRole('button', { name: /^Remove/ })).toHaveCount(0)
  await expect(section.getByRole('button', { name: 'Add from files' })).toBeVisible()
})

test('shows how far a big one is, and can be stopped', async ({ page }) => {
  await begin(page)
  const section = await settings(page)
  const terms = Array.from({ length: 5000 }, (_, n) => [
    `語${n}`,
    '',
    '',
    '',
    0,
    [`meaning ${n} ${'of a word '.repeat(20)}`],
    n,
    '',
  ])
  await choose(page, 'Add from files', archive('big.zip', yomitan('Big', terms, 150)))
  await expect(section.getByText(/^Reading it, \d+%/)).toBeVisible()
  await expect(section.getByRole('progressbar', { name: 'Adding your dictionary' })).toBeVisible()
  await section.getByRole('button', { name: 'Cancel' }).click()
  await expect(section.getByRole('progressbar')).toHaveCount(0)
  await page.reload()
  await expect(section.getByRole('button', { name: 'Add from files' })).toBeVisible()
  await expect(section.getByRole('button', { name: /^Remove/ })).toHaveCount(0)
})

test('looks up the base form that another dictionary knows', async ({ page }) => {
  await begin(page)
  await settings(page)
  // The first only has the form, by pointing to the word it belongs to.
  const forms = zipSync({
    'index.json': strToU8('{"title":"Forms","format":3,"revision":"1","sourceLanguage":"es"}'),
    'term_bank_1.json': strToU8(
      JSON.stringify([
        ['sábado', '', '', '', 0, ['Saturday'], 0, ''],
        ['sábados', '', '', '', 0, [['sábado', ['plural']]], 0, ''],
      ]),
    ),
  })
  await choose(page, 'Add from files', [
    archive('forms.zip', Buffer.from(forms)),
    list('Plain.txt', 'sábado\tthe day after Friday'),
  ])
  await expect(page.getByText('Added "Plain" for Spanish')).toBeVisible()
  const panel = await open(page, 'sábados')
  await expect(panel.getByRole('button', { name: 'Saturday' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'the day after Friday' })).toBeVisible()
})
