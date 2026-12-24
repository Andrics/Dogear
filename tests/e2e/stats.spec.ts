import { expect, type Page, test } from '@playwright/test'
import { begin, openStory } from './helpers'

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => {
    throw error
  })
})

const stats = (page: Page) =>
  page.getByRole('navigation').getByRole('link', { name: 'Stats' }).click()

test('keeps the time spent reading, and not the time away', async ({ page }) => {
  await page.clock.install()
  await begin(page)
  await openStory(page)
  // Nobody touches anything for half an hour, so only the first two minutes count.
  await page.clock.runFor('30:00')
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await stats(page)

  await expect(page.getByRole('button', { name: 'Time 2 min' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Reading' })).toContainText('2 min')
  await expect(page.getByRole('listitem').filter({ hasText: 'Listening' })).toContainText('0 min')
})

test('shows what was read, for each range and as a table', async ({ page }) => {
  await begin(page)
  await openStory(page)
  await page.getByRole('button', { name: /I know the other \d+/ }).click()
  await expect(page.getByRole('heading', { name: /library/ })).toBeVisible()
  await stats(page)

  await expect(page.getByText('Lessons finished')).toBeVisible()
  await page.getByRole('button', { name: /^Words read 1\d\d$/ }).click()
  const bars = page.locator('.bars button')
  await expect(bars).toHaveCount(30)
  await bars.last().focus()
  await expect(page.locator('.chart-readout').first()).toContainText(/1\d\d words read/)

  await page.getByRole('button', { name: '12 months' }).click()
  await expect(bars).toHaveCount(12)
  await expect(page.getByText('This month')).toBeVisible()
  await page.getByRole('button', { name: 'Show as table' }).click()
  await expect(page.getByRole('row')).toHaveCount(13)
  await expect(page.getByRole('row').nth(1)).toContainText(/1\d\d/)
  await expect(page.getByText('You studied on 1 day in the past year')).toBeVisible()

  // A wide table scrolls by itself, and never the whole page.
  const spills = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(spills).toBe(false)
})
