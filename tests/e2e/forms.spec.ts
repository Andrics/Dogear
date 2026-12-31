import { createHash } from 'node:crypto'
import { expect, type Page, test } from '@playwright/test'
import { packDictionary } from '../../src/lib/dictfile'
import { ENGINE } from '../../src/lib/splitpack'
import { begin } from './helpers'

const headers = { 'Access-Control-Allow-Origin': '*' }
const PLACE = 'https://andrics.github.io/Dogear'
const list = packDictionary<string>('es', 3, [
  ['comía', 'comer'],
  ['comieron', 'comer'],
  ['casas', 'casa'],
])
const splitter = Buffer.from('Stands in for the real splitter')

const offer = (lang: string, file: string, data: Uint8Array) => ({
  lang,
  file,
  size: data.length,
  sha256: createHash('sha256').update(data).digest('hex'),
})

async function publish(page: Page, broken = false) {
  await page.route(`${PLACE}/catalog.json`, (route) =>
    route.fulfill({
      headers,
      json: {
        format: 1,
        dictionaries: [],
        forms: [{ ...offer('es', 'es-forms.dogear', list), words: 3 }],
        splitters: [{ ...offer('ja', 'ja-words.dogear', splitter), engine: ENGINE }],
      },
    }),
  )
  await page.route(`${PLACE}/es-forms.dogear`, (route) =>
    route.fulfill({ headers, body: Buffer.from(list) }),
  )
  await page.route(`${PLACE}/ja-words.dogear`, (route) =>
    route.fulfill({ headers, body: splitter }),
  )
  await page.route('**/splitter.worker*', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `onmessage = ({ data }) => postMessage(${broken}
        ? { error: 'Out of memory' }
        : 'forms' in data
          ? { bases: data.forms.map((f) => (f.startsWith('食べ') ? '食べる' : f)) }
          : { words: (data.sentences ?? []).map((s) => s.split(/(?<=。)|(?=。)/).map((text) => ({ text }))) })`,
    }),
  )
}

/** Reads a text and knows every word in it. */
async function know(page: Page, text: string) {
  await page.goto('/#/import')
  await page.getByRole('textbox', { name: 'Title' }).fill('1')
  await page.getByRole('textbox', { name: /^Text/ }).fill(text)
  await page.getByRole('button', { name: 'Add and read' }).click()
  await page.getByRole('button', { name: /I know/ }).click()
  await expect(page.getByRole('heading', { name: /library/ })).toBeVisible()
}

const stats = (page: Page) =>
  page.getByRole('navigation').getByRole('link', { name: 'Stats' }).click()
const every = (page: Page) => page.locator('.hero p').filter({ hasText: 'words you know' })
const together = (page: Page) => page.locator('.form-count')

test('counts the forms of a word as one, next to every form', async ({ page }) => {
  await begin(page)
  await publish(page)
  await know(page, 'Comer comía comieron casa casas perro.')
  await stats(page)
  await expect(every(page).locator('strong')).toHaveText('6')
  await page.getByRole('button', { name: /^Download list/ }).click()
  await expect(page.getByText('The Spanish word forms are ready')).toBeVisible()
  await expect(together(page).locator('strong')).toHaveText('3')
  await expect(every(page).locator('strong')).toHaveText('6')

  // It is here to stay, and follows what is learned.
  await know(page, 'Gato comía.')
  await page.reload()
  await stats(page)
  await expect(together(page).locator('strong')).toHaveText('4')

  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Remove the Spanish word forms' }).click()
  await expect(page.getByRole('button', { name: 'Remove the Spanish word forms' })).toHaveCount(0)
  await stats(page)
  await expect(page.getByRole('button', { name: /^Download list/ })).toBeVisible()
  await expect(every(page).locator('strong')).toHaveText('7')
})

test('counts Japanese with the word splitter, and says when that fails', async ({ page }) => {
  await begin(page, '日本語')
  await publish(page)
  await stats(page)
  await page.getByRole('button', { name: 'Download the Japanese word splitter' }).click()
  await expect(together(page).locator('strong')).toHaveText('0')
  await know(page, '食べました。食べる。本。')
  await stats(page)
  await expect(every(page).locator('strong')).toHaveText('3')
  await expect(together(page).locator('strong')).toHaveText('2')

  // What was found is kept, so a splitter that stops working is only missed for new words.
  await publish(page, true)
  await page.reload()
  await expect(together(page).locator('strong')).toHaveText('2')
})

for (const [language, reason] of [
  ['Korean', /it would be wrong.*particles/],
  ['Vietnamese', /don't change their form/],
] as const) {
  test(`gives no second number for ${language}`, async ({ page }) => {
    await begin(page)
    await publish(page)
    await page.getByLabel("Language you're learning").selectOption(language)
    await stats(page)
    await expect(together(page)).toHaveText(reason)
    await expect(together(page).locator('strong')).toHaveCount(0)
  })
}
