import { expect, type Page, test } from '@playwright/test'
import { begin, savedWord } from './helpers'

test.beforeEach(async ({ page }) => {
  // Any uncaught error fails the test that caused it.
  page.on('pageerror', (error) => {
    throw error
  })
  await begin(page)
  await page.goto('/#/words')
  await page.getByLabel('Word list file').setInputFiles({
    name: 'list.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'term,meaning,status,context\n' +
        'mercado,,1,Clara va al mercado.\ngato,cat,3,\nperro,dog,5,\nClara,,0,\nlibro viejo,old book,2,\n',
    ),
  })
  await expect(page.getByText('5 words added')).toBeVisible()
})

const details = (page: Page) => page.getByRole('complementary', { name: /^Details of/ })
const show = (page: Page, list: string) => page.getByLabel('Show').selectOption(list)

test('shows each kind of saved word with its level and meaning', async ({ page }) => {
  await expect(page.locator('.word-list li')).toHaveCount(3)
  await expect(savedWord(page, 'gato')).toHaveText(/Getting there3gatocat/)
  await expect(savedWord(page, 'mercado')).toContainText('No meaning yet')
  for (const [list, text] of [
    ['known', 'perro'],
    ['phrases', 'libro viejo'],
    ['ignored', 'Clara'],
  ] as const) {
    await show(page, list)
    await expect(page.locator('.word-list strong')).toHaveText([text])
  }
  await show(page, 'all')
  await page.getByLabel('Order').selectOption('level')
  await expect(page.locator('.word-list strong')).toHaveText([
    'mercado',
    'libro viejo',
    'gato',
    'perro',
    'Clara',
  ])
  // A search looks in every list.
  await show(page, 'learning')
  await page.getByRole('searchbox').fill('dog')
  await expect(page.locator('.word-list strong')).toHaveText(['perro'])
})

test('changes a word in its details', async ({ page }) => {
  await savedWord(page, 'mercado').getByRole('button').click()
  await expect(details(page).getByText('Clara va al mercado.')).toBeVisible()
  await details(page).getByRole('button', { name: 'market', exact: true }).click()
  await expect(details(page).getByLabel('Meaning')).toHaveValue('market')
  await details(page).getByLabel('Note').fill('Saturdays')
  // Leaving the note for a button keeps both changes.
  await details(page).getByRole('button', { name: 'Known', exact: true }).click()
  // The word is off the list of words being learned, and still open.
  await expect(details(page).locator('footer p')).toHaveText('Known')
  await details(page).getByRole('button', { name: 'Close' }).click()
  await expect(savedWord(page, 'mercado')).toHaveCount(0)

  await page.reload()
  await show(page, 'known')
  await expect(savedWord(page, 'mercado')).toContainText('market')
  await savedWord(page, 'mercado').getByRole('button').click()
  await expect(details(page).getByLabel('Note')).toHaveValue('Saturdays')
})

test('removes a word and brings it back', async ({ page }) => {
  await savedWord(page, 'gato').getByRole('button').click()
  await page.getByRole('button', { name: 'Remove word' }).click()
  await expect(details(page)).toHaveCount(0)
  await expect(savedWord(page, 'gato')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(savedWord(page, 'gato')).toContainText('cat')
})

test('goes back to the same word in the list with the keyboard', async ({ page }) => {
  const row = savedWord(page, 'gato').getByRole('button')
  await row.press('Enter')
  await expect(details(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(details(page)).toHaveCount(0)
  await expect(row).toBeFocused()
})

test('fits a small phone, with no button over another', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await savedWord(page, 'gato').getByRole('button').click()
  const boxes = await details(page)
    .locator('.stage')
    .evaluateAll((buttons) =>
      buttons.map((b) => {
        const { left, right } = b.getBoundingClientRect()
        return { left, right, cut: b.scrollWidth > b.clientWidth }
      }),
    )
  expect(boxes).toHaveLength(6)
  let end = 0
  for (const { left, right, cut } of boxes) {
    expect(left).toBeGreaterThanOrEqual(end)
    expect(cut).toBe(false)
    end = right
  }
  expect(end).toBeLessThanOrEqual(320)
  // The details cover the whole screen, tabs included.
  await expect(page.getByRole('navigation')).toBeHidden()
  await details(page).getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('navigation')).toBeVisible()
})

test('keeps the level buttons in view next to the list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await savedWord(page, 'mercado').getByRole('button').click()
  await expect(details(page).getByRole('button', { name: 'market', exact: true })).toBeVisible()
  await expect(details(page).locator('.stage').first()).toBeInViewport({ ratio: 1 })
  // The list stays usable, so another word is one press away.
  await savedWord(page, 'gato').getByRole('button').click()
  await expect(details(page).getByLabel('Meaning')).toHaveValue('cat')
})
