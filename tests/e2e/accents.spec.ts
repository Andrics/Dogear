import { createHash } from 'node:crypto'
import { expect, type Page, test } from '@playwright/test'
import type { StoredAccent } from '../../src/lib/accents'
import { packDictionary } from '../../src/lib/dictfile'
import { begin, word } from './helpers'

const files = {
  'ja.dogear': packDictionary('ja', 3, [
    ['食べる', { w: '食べる', r: 'たべる', s: [['ichidan verb', 'to eat']], c: ['v1'] }],
    ['橋', { w: '橋', r: 'はし', s: [['noun', 'bridge']] }],
    ['箸', { w: '箸', r: 'はし', s: [['noun', 'chopsticks']] }],
  ]),
  'ja-accents.dogear': packDictionary<StoredAccent>('ja', 3, [
    ['食べる', ['たべる', 2]],
    ['橋', ['はし', 2]],
    ['箸', ['はし', 1]],
  ]),
}

async function publish(page: Page) {
  const headers = { 'Access-Control-Allow-Origin': '*' }
  const offer = (file: keyof typeof files) => ({
    lang: 'ja',
    file,
    size: files[file].length,
    sha256: createHash('sha256').update(files[file]).digest('hex'),
    words: 3,
  })
  await page.route('https://andrics.github.io/Dogear/catalog.json', (route) =>
    route.fulfill({
      headers,
      json: {
        format: 1,
        dictionaries: [offer('ja.dogear')],
        accents: [offer('ja-accents.dogear')],
      },
    }),
  )
  for (const [name, data] of Object.entries(files)) {
    await page.route(`https://andrics.github.io/Dogear/${name}`, (route) =>
      route.fulfill({ headers, body: Buffer.from(data) }),
    )
  }
}

test('shows the pitch accent of a tapped word once it is downloaded', async ({ page }) => {
  await begin(page, '日本語')
  await publish(page)
  await page.goto('/#/import')
  await page.getByRole('textbox', { name: 'Title' }).fill('橋')
  await page.getByRole('textbox', { name: /^Text/ }).fill('箸で食べました。')
  await page.getByRole('button', { name: 'Add and read' }).click()

  const accent = page.getByRole('list', { name: 'Pitch accent' })
  await word(page, '箸').click()
  await page.getByRole('button', { name: /Download a Japanese dictionary/ }).click()
  await expect(page.getByRole('button', { name: 'chopsticks' })).toBeVisible()
  await expect(accent).toHaveCount(0)
  await page.getByRole('button', { name: 'Close' }).click()

  await page.getByRole('button', { name: 'Reader options' }).click()
  await page.getByRole('button', { name: 'Download the Japanese pitch accents' }).click()
  await expect(page.getByText('The Japanese pitch accents are ready')).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Download the Japanese pitch accents' }),
  ).toHaveCount(0)

  // Another word with the same kana falls elsewhere, and this one is only known by its kanji.
  await page.reload()
  await word(page, '箸').click()
  await expect(accent).toHaveText('はし1, falls after は')
  await expect(accent.locator('.high')).toHaveText('は')
  await page.getByRole('button', { name: 'Close' }).click()
  // A bent word shows the accent of the form that dictionaries list.
  await word(page, '食').click()
  await expect(accent).toHaveText('たべる2, falls after べ')
  await expect(accent.locator('.falls')).toHaveText('べ')

  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Remove the Japanese pitch accents' }).click()
  await expect(
    page.getByRole('button', { name: 'Download the Japanese pitch accents' }),
  ).toBeVisible()
  // The dictionary is kept in the same place, and stays.
  await page.goBack()
  await word(page, '箸').click()
  await expect(page.getByRole('button', { name: 'chopsticks' })).toBeVisible()
  await expect(accent).toHaveCount(0)
})
