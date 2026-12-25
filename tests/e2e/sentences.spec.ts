import { expect, type Page, test } from '@playwright/test'
import { begin, openStory, word } from './helpers'

const SENTENCE = 'Todos los sábados, Clara va al mercado.'

/** Moves the clock, so that saved cards are due. */
const daysLater = async (page: Page, days: number) => {
  await page.clock.setFixedTime(Date.now() + days * 86_400_000)
  await page.goto('/#/review')
  await page.reload()
}

test('saves a sentence with its translation and reviews it', async ({ page }) => {
  await begin(page)
  await openStory(page)
  await word(page, 'mercado').click()
  await page.getByRole('button', { name: 'Save sentence' }).click()
  await expect(page.getByLabel('What the sentence means')).toHaveValue(
    'Every Saturday, Clara goes to the market.',
  )
  // The words in it stay as they were.
  await expect(word(page, 'Clara')).toHaveClass(/new/)

  await daysLater(page, 2)
  await expect(page.locator('.card h1')).toContainText(SENTENCE)
  // Typing is for words.
  await page.getByLabel('How to review').selectOption('type')
  await page.getByRole('button', { name: 'Show meaning' }).click()
  await expect(page.locator('.card-meaning')).toHaveText(
    'Every Saturday, Clara goes to the market.',
  )
  await page.getByRole('button', { name: /Knew it/ }).click()
  await expect(page.getByRole('heading', { name: '1 reviewed' })).toBeVisible()
  await expect(page.getByText(/You're learning 1 sentence\./)).toBeVisible()
})

test('lists saved sentences, and brings a removed one back', async ({ page }) => {
  await begin(page)
  await openStory(page)
  await word(page, 'mercado').click()
  await page.getByRole('button', { name: 'Save sentence' }).click()
  await expect(page.getByRole('button', { name: 'Remove sentence card' })).toBeVisible()
  await page.goto('/#/words')
  await page.getByRole('button', { name: 'Sentences 1' }).click()
  await expect(page.getByText(SENTENCE)).toBeVisible()
  await page.getByRole('button', { name: `Remove ${SENTENCE}` }).click()
  await expect(page.getByRole('button', { name: 'Sentences 0' })).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Sentences 1' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Sentences 1' })).toBeVisible()
})

test('translates a sentence that was saved without a meaning while reviewing', async ({ page }) => {
  await begin(page)
  await page.goto('/#/import')
  await page.getByRole('textbox', { name: /^Text/ }).fill('El gato duerme.')
  await page.getByRole('button', { name: 'Add and read' }).click()
  await word(page, 'gato').click()
  await page.getByRole('button', { name: 'Save sentence' }).click()
  await expect(page.getByLabel('What the sentence means')).toHaveValue('')

  await daysLater(page, 2)
  await page.getByRole('button', { name: 'Show meaning' }).click()
  await page.getByRole('button', { name: 'Translate' }).click()
  await expect(page.locator('.card-meaning')).toHaveText('A translation')
  await page.goto('/#/words')
  await page.getByRole('button', { name: 'Sentences 1' }).click()
  await expect(page.getByLabel('Meaning of El gato duerme.')).toHaveValue('A translation')
})
