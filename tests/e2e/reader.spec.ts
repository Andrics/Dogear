import { expect, type Page, test } from '@playwright/test'
import { begin, openStory, word } from './helpers'

test.beforeEach(({ page }) => {
  // Any uncaught error fails the test that caused it.
  page.on('pageerror', (error) => {
    throw error
  })
})

const counts = async (page: Page) =>
  (await page.getByLabel('Words in this lesson').locator('dd').allTextContents()).map(Number)

test('a tapped new word starts at 1, and the counts follow', async ({ page }) => {
  await begin(page)
  await openStory(page)
  const [known, seen, unknown = 0] = await counts(page)
  expect([known, seen]).toEqual([0, 0])
  expect(unknown).toBeGreaterThan(50)

  await word(page, 'mercado').click()
  await expect(word(page, 'mercado')).toHaveClass(/s1/)
  await expect.poll(() => counts(page)).toEqual([0, 1, unknown - 1])
  await page.getByRole('button', { name: 'Known', exact: true }).click()
  await expect.poll(() => counts(page)).toEqual([1, 0, unknown - 1])

  // A word that already has a level keeps it.
  await page.getByRole('button', { name: 'Close' }).click()
  await word(page, 'mercado').click()
  await expect.poll(() => counts(page)).toEqual([1, 0, unknown - 1])
})

test('the level can be left to the person', async ({ page }) => {
  await begin(page)
  await openStory(page)
  await page.getByRole('button', { name: 'Reader options' }).click()
  await page.getByLabel('Start new words at 1').uncheck()
  await page.getByRole('heading', { name: 'La página doblada' }).click()
  await expect(page.getByLabel('Start new words at 1')).toHaveCount(0)

  await word(page, 'mercado').click()
  await expect(page.locator('.panel').getByText('New word')).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(word(page, 'mercado')).toHaveClass(/new/)

  await page.reload()
  await page.getByRole('button', { name: 'Reader options' }).click()
  await expect(page.getByLabel('Start new words at 1')).not.toBeChecked()
})

test('nothing covers the text, and Japanese words keep apart', async ({ page }) => {
  await begin(page, '日本語')
  await page.getByRole('link', { name: '折られたページ' }).click()
  await expect(page.locator('.word').first()).toBeVisible()
  const { fold, words } = await page.evaluate(() => {
    const sheet = document.querySelector('.sheet')?.getBoundingClientRect()
    const mark = getComputedStyle(document.querySelector('.fold') as Element, '::after')
    return {
      fold: {
        left: (sheet?.right ?? 0) - Number.parseFloat(mark.width),
        bottom: (sheet?.top ?? 0) + Number.parseFloat(mark.height),
      },
      words: [...document.querySelectorAll('.text .word, .counts div')].map((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect()
        return { left, right, top, bottom, word: el.matches('.word') }
      }),
    }
  })
  expect(words.filter((w) => w.right > fold.left && w.top < fold.bottom)).toEqual([])
  const touching = words.filter((w, i) => {
    const next = words[i + 1]
    return w.word && next && Math.abs(next.top - w.top) < 2 && next.left - w.right < 2
  })
  expect(touching).toEqual([])
})
