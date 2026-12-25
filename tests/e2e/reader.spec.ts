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

  // No word is split over two lines, and no line starts with a comma or full stop.
  const badLines = await page.evaluate(() => {
    const bad: string[] = []
    const parts = [...document.querySelectorAll('.text .word, .text .kept > :last-child')]
    for (const [i, el] of parts.entries()) {
      const box = el.getBoundingClientRect()
      const before = parts[i - 1]?.getBoundingClientRect()
      const split = el.getClientRects().length > 1
      const starts = !el.matches('.word') && !!before && box.top > before.bottom
      if (split || starts) bad.push(el.textContent ?? '')
    }
    return bad
  })
  expect(badLines).toEqual([])
  expect(await page.locator('.text .kept').count()).toBeGreaterThan(10)
})

const paste = async (page: Page, text: string) => {
  await page.goto('/#/import')
  await page.getByRole('textbox', { name: 'Title' }).fill('Texto')
  await page.getByRole('textbox', { name: /^Text/ }).fill(text)
  await page.getByRole('button', { name: 'Add and read' }).click()
  await expect(page.locator('.text')).toBeVisible()
}

const drag = async (page: Page, from: string, to: string) => {
  const middle = async (text: string) => {
    await word(page, text).scrollIntoViewIfNeeded()
    const box = await word(page, text).boundingBox()
    if (!box) throw new Error(`${text} is not on the page`)
    return [box.x + box.width / 2, box.y + box.height / 2] as const
  }
  await middle(to)
  await page.mouse.move(...(await middle(from)))
  await page.mouse.down()
  await page.mouse.move(...(await middle(to)), { steps: 12 })
  await page.mouse.up()
}

test('a highlight that reaches the end of the page goes on to the next', async ({ page }) => {
  await begin(page)
  // One sentence over 25 lines, too long to stay on one page.
  const lines = Array.from(
    { length: 25 },
    (_, i) => `linea${'abcdefghijklmnopqrstuvwxy'[i]} y ${'sigue '.repeat(6)}`,
  )
  await paste(page, `${lines.join('\n')}\nfin. Otra frase.`)
  await expect(page.getByText('Page 1 of 2')).toBeVisible()
  await word(page, 'lineat').click()
  await expect(page.locator('.panel h2')).toHaveText('lineat')
  // The last line of the page ends with its seventh word.
  const last = page.locator('.text .word').last()
  await last.evaluate((el) => {
    el.classList.add('last')
  })
  const line = page.locator('.text p').last()
  await line.scrollIntoViewIfNeeded()
  const from = await line.locator('.word').nth(5).boundingBox()
  const to = await last.boundingBox()
  if (!from || !to) throw new Error('The last line is not on the page')
  await page.keyboard.press('Escape')
  await page.mouse.move(from.x + 5, from.y + 5)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + 5, { steps: 8 })
  await page.mouse.up()

  await expect(page.getByText('Page 2 of 2')).toBeVisible()
  await expect(page.locator('.text .word.selected')).toHaveText(['lineau'])
  await expect(page.locator('.panel h2')).toHaveText('sigue sigue sigue lineau')
  // The next tap in the same sentence adds to it, and doesn't open the word on its own.
  await page.locator('.text .word').nth(2).click()
  await expect(page.locator('.panel h2')).toHaveText('sigue sigue sigue lineau y sigue')
  await expect(page.locator('.text .word').nth(1)).toHaveClass(/new/)
  await page.getByRole('button', { name: 'Drop last word' }).click()
  await expect(page.locator('.panel h2')).toHaveText('sigue sigue sigue lineau y')
  // After that, a tap opens a word again.
  await word(page, 'y').click()
  await expect(page.locator('.panel h2')).toHaveText('y')
})

test('highlights a sentence that is spread over lines, and only that one', async ({ page }) => {
  await begin(page)
  await paste(page, 'El gato negro\nduerme mucho. Luego come.')
  await drag(page, 'negro', 'mucho')
  await expect(page.locator('.panel h2')).toHaveText('negro duerme mucho')
  await page.getByRole('button', { name: 'Close' }).click()
  await drag(page, 'duerme', 'come')
  await expect(page.locator('.panel h2')).toHaveText('duerme mucho')
})

test('keeps a Japanese quote in its sentence', async ({ page }) => {
  await begin(page, '日本語')
  await paste(page, '「猫です。」と言った。本です。')
  await word(page, '猫').click()
  await expect(page.locator('.sentence-tools [lang]').first()).toHaveText('「猫です。」と言った。')
})

test('bookmarks a place, and goes back to it later and from another page', async ({ page }) => {
  await begin(page)
  const names = 'abcdefghijklmnopqrstuvwxyz'
  await paste(
    page,
    [...names].map((c) => `La casa${c} tiene ${'muchas '.repeat(16)}puertas.`).join('\n'),
  )
  await expect(page.getByText('Page 1 of 4')).toBeVisible()
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await expect(page.getByText('Page 2 of 4')).toBeVisible()
  await word(page, 'casam').click()
  await page.getByRole('button', { name: 'Bookmarks' }).click()
  await page.getByRole('button', { name: 'Add a bookmark here' }).click()
  await expect(page.locator('.bookmarked')).toContainText('casam')
  await expect(page.getByRole('button', { name: 'Remove the bookmark here' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await expect(page.getByText('Page 3 of 4')).toBeVisible()
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await page.getByRole('link', { name: 'Texto', exact: true }).click()
  await page.getByRole('button', { name: /Go to your bookmark on page 2/ }).click()
  await expect(page.getByText('Page 2 of 4')).toBeVisible()
  await expect(word(page, 'casam')).toBeInViewport()
  await expect(page.getByRole('button', { name: /Go to your bookmark/ })).toHaveCount(0)

  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await page.getByRole('button', { name: 'Bookmarks' }).click()
  await page.getByRole('button', { name: /^La casam .* Page 2$/ }).click()
  await expect(word(page, 'casam')).toBeInViewport()
  await page.getByRole('button', { name: 'Bookmarks' }).click()
  await page.getByRole('button', { name: /^Remove the bookmark at La casam/ }).click()
  await expect(page.locator('.bookmarked')).toHaveCount(0)
})
