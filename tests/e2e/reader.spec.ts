import { expect, type Page, test } from '@playwright/test'
import { begin, openStory, word } from './helpers'

test.beforeEach(({ page }) => {
  // Any uncaught error fails the test that caused it.
  page.on('pageerror', (error) => {
    throw error
  })
})

test('a tapped new word starts at 1, and keeps a level it already has', async ({ page }) => {
  await begin(page)
  await openStory(page)
  await word(page, 'mercado').click()
  await expect(word(page, 'mercado')).toHaveClass(/s1/)
  await page.getByRole('button', { name: 'Known', exact: true }).click()
  await page.getByRole('button', { name: 'Close' }).click()
  await word(page, 'mercado').click()
  await expect(page.getByRole('button', { name: 'Known', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test('the level can be left to the person', async ({ page }) => {
  await begin(page)
  await openStory(page)
  await page.getByRole('button', { name: 'Reader options' }).click()
  await page.getByLabel('Start new words at 1').uncheck()
  await page.locator('.turn .hint').click()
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
      words: [...document.querySelectorAll('.text .word')].map((el) => {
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

/** Moves a finger over the screen, after resting it on the first point for a while. */
async function finger(page: Page) {
  const touch = await page.context().newCDPSession(page)
  return async (points: { x: number; y: number }[], rest = 0) => {
    for (const [i, point] of points.entries()) {
      const type = i === 0 ? 'touchStart' : 'touchMove'
      await touch.send('Input.dispatchTouchEvent', { type, touchPoints: [point] })
      if (i === 0 && rest) await page.waitForTimeout(rest)
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
}
const sideways = (from: number, to: number, y = 500) =>
  Array.from({ length: 9 }, (_, i) => ({ x: from + ((to - from) * i) / 8, y }))

test('dragging the page sideways turns it, and nothing else', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'needs a touch screen')
  await begin(page)
  await paste(
    page,
    Array.from({ length: 26 }, (_, i) => `Línea ${i} ${'muchas '.repeat(16)}puertas.`).join('\n'),
  )
  const swipe = await finger(page)
  const shown = (n: number) => expect(page.getByText(`Page ${n} of 4`)).toBeVisible()
  const settled = async () => {
    await expect
      .poll(() =>
        page.locator('.sheet').evaluate((el) => ({
          left: el.getBoundingClientRect().left,
          moving: el.getAnimations().length,
        })),
      )
      .toEqual({ left: 0, moving: 0 })
    await expect(page.locator('.text .selected')).toHaveCount(0)
    await expect(page.locator('.text .word:not(.new)')).toHaveCount(0)
  }
  await shown(1)
  // There is nothing before the first page.
  await swipe(sideways(60, 340))
  await settled()
  await shown(1)
  await swipe(sideways(340, 60))
  await shown(2)
  await settled()
  await swipe(sideways(60, 340))
  await shown(1)
  await settled()
  // From the very edge, it's Android's back gesture.
  await swipe(sideways(408, 120))
  await settled()
  await shown(1)
  await swipe(sideways(340, 60))
  await shown(2)
  await settled()
  await swipe(sideways(340, 60))
  await shown(3)
  await settled()
  await swipe(sideways(340, 60))
  await shown(4)
  await settled()
  // The last page is only finished with its button.
  await swipe(sideways(340, 60))
  await settled()
  await shown(4)
})

test('a finger selects words sideways, and still scrolls up and down', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'needs a touch screen')
  await begin(page)
  await openStory(page)
  const swipe = await finger(page)
  const middle = async (text: string) => {
    const box = await word(page, text).boundingBox()
    if (!box) throw new Error(`${text} is not shown`)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const [from, to] = [await middle('Todos'), await middle('sábados')]
  await swipe(
    [0, 0.2, 0.4, 0.6, 0.8, 1].map((k) => ({ x: from.x + (to.x - from.x) * k, y: from.y })),
    300,
  )
  await expect(page.locator('.panel h2')).toHaveText('Todos los sábados')
  await expect(page.locator('.panel')).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()

  const start = { x: to.x, y: 600 }
  await swipe([0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => ({ x: start.x, y: start.y - k * 40 })))
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(50)
  await expect(page.locator('.text .selected')).toHaveCount(0)
})

test('keeps the place in a lesson that was split into sentences differently before', async ({
  page,
}) => {
  await begin(page)
  await paste(
    page,
    Array.from({ length: 60 }, (_, i) => `Frase ${'larga '.repeat(9)}${i}.`).join('\n'),
  )
  const id = page.url().split('/').at(-1) as string
  await page.goto('/#/library')
  // As if it had been made of twice as many sentences.
  await page.evaluate(
    (id) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('dogear')
        open.onsuccess = () => {
          const store = open.result.transaction('lessons', 'readwrite').objectStore('lessons')
          const read = store.get(id)
          read.onsuccess = () => {
            const change = { sentences: 120, position: 80, bookmarks: [{ sentence: 100, at: 1 }] }
            const write = store.put({ ...read.result, ...change })
            write.onsuccess = () => resolve()
            write.onerror = () => reject(write.error)
          }
        }
      }),
    id,
  )
  await page.reload()
  await page.getByRole('link', { name: 'Texto', exact: true }).click()
  // Sentence 40 of 60, at 16 to a page.
  await expect(page.getByText('Page 3 of 4')).toBeVisible()
  await expect(page.getByRole('button', { name: /bookmark on page 4/ })).toBeVisible()
})
