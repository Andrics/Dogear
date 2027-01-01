import { expect, type Page, test } from '@playwright/test'
import { begin, openStory, word } from './helpers'

/** Stands in for the clock above and the buttons below the app on an Android phone. */
async function phoneBars(page: Page) {
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 40, bottom: 48 } })
}

const box = async (page: Page, selector: string) => {
  const found = await page.locator(selector).first().boundingBox()
  if (!found) throw new Error(`${selector} can't be seen`)
  return { ...found, bottom: found.y + found.height }
}

const toEnd = (page: Page) => page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
const scrolled = (page: Page) => page.evaluate(() => window.scrollY)

test('the top bar stays on a computer, also above the progress of a lesson', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'computer', 'a phone has the tabs at the bottom')
  await page.setViewportSize({ width: 1155, height: 600 })
  await begin(page)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'DeepL' })).toBeVisible()
  await toEnd(page)
  expect(await scrolled(page)).toBeGreaterThan(100)
  expect((await box(page, '.topbar')).y).toBe(0)

  // The next page starts at its top, and going back finds about the old place.
  // Only about, since parts of the page may still be loading when the browser goes there.
  await page.getByRole('link', { name: 'Library', exact: true }).click()
  await expect(page.getByRole('heading', { name: /library/ })).toBeVisible()
  expect(await scrolled(page)).toBe(0)
  await page.goBack()
  await expect.poll(() => scrolled(page)).toBeGreaterThan(100)

  await page.goto('/#/library')
  await openStory(page)
  await toEnd(page)
  expect(await scrolled(page)).toBeGreaterThan(100)
  const bar = await box(page, '.topbar')
  const head = await box(page, '.reader-head')
  const panel = await box(page, '.panel')
  expect(bar.y).toBe(0)
  expect(Math.abs(head.y - bar.bottom)).toBeLessThan(1)
  expect(panel.y).toBeGreaterThanOrEqual(head.bottom)
  expect(panel.bottom).toBeLessThanOrEqual(600)
  // Nothing lies over the lesson's own buttons.
  await page.getByRole('button', { name: 'Reader options' }).click()
  await expect(page.getByLabel('Start new words at 1')).toBeVisible()
})

test('the shortcuts next to the text are small keys in a sentence', async ({ page }, info) => {
  test.skip(info.project.name !== 'computer', 'a phone has no keys')
  await begin(page)
  await openStory(page)
  const keys = page.locator('.legend kbd')
  const first = await keys.nth(0).boundingBox()
  const second = await keys.nth(1).boundingBox()
  expect(first?.width).toBeLessThan(40)
  expect(second?.y).toBe(first?.y)
})

test('long pages end above the tabs, and do not show behind the clock', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'a computer has neither')
  await begin(page)
  await phoneBars(page)
  for (const path of ['settings', 'stats', 'words', 'import', 'stories', 'review', 'library']) {
    await page.goto(`/#/${path}`)
    await expect(page.locator(`.view-${path} .page`)).toBeVisible()
    await toEnd(page)
    const last = await box(page, '.page > :last-child')
    const tabs = await box(page, '.topbar nav')
    expect(last.bottom, path).toBeLessThanOrEqual(tabs.y)
  }
  const behindClock = await page.evaluate(() => {
    const { height, position, backgroundColor } = getComputedStyle(document.body, '::before')
    return {
      height,
      position,
      solid: backgroundColor === getComputedStyle(document.body).backgroundColor,
    }
  })
  expect(behindClock).toEqual({ height: '40px', position: 'fixed', solid: true })

  await page.goto('/#/library')
  await openStory(page)
  await toEnd(page)
  const turn = await box(page, '.turn')
  const { height } = page.viewportSize() ?? { height: 0 }
  expect(turn.bottom).toBeLessThanOrEqual(height - 48)
  await word(page, 'mercado').click()
  await expect(page.locator('.panel:not(.legend)')).toBeVisible()
})

test('no button sticks to the field next to it', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { dogearDeepL: { saved: async () => false } })
  })
  await begin(page)
  for (const path of ['settings', 'import', 'subtitles', 'words', 'stories', 'library']) {
    await page.goto(`/#/${path}`)
    await expect(page.locator(`.view-${path} main`)).toBeVisible()
    if (path === 'settings') {
      await expect(page.getByLabel('DeepL API key')).toBeVisible()
      await expect(page.getByLabel('Code from Dropbox')).toBeVisible()
    }
    const stuck = await page.evaluate(() => {
      const shown = (selector: string) =>
        [...document.querySelectorAll(`main :is(${selector})`)]
          .map((el) => ({ el, at: el.getBoundingClientRect() }))
          .filter(({ el, at }) => el.checkVisibility() && at.width > 1)
      const near = 4
      return shown(
        'input:not([type=checkbox], [type=radio], [type=file]), textarea, select',
      ).flatMap(({ at: a }) =>
        shown('button, .button')
          .filter(
            ({ at: b }) =>
              a.left < b.right + near &&
              b.left < a.right + near &&
              a.top < b.bottom + near &&
              b.top < a.bottom + near,
          )
          .map(({ el }) => el.textContent || el.getAttribute('aria-label')),
      )
    })
    expect(stuck, path).toEqual([])
  }
})

test('a plain page in place of a lesson has the bar, clear of the clock', async ({
  page,
}, info) => {
  await begin(page)
  if (info.project.name === 'phone') await phoneBars(page)
  // Lessons that are gone, and choosing what to make subtitles for.
  for (const path of ['read/gone', 'watch/gone', 'subtitles/gone', 'subtitles']) {
    await page.goto(`/#/${path}`)
    await expect(page.locator('main.page h1')).toBeVisible()
    const title = await box(page, 'main.page h1')
    const bar = await box(page, '.topbar')
    expect(title.y, path).toBeGreaterThanOrEqual(Math.max(bar.bottom, 40))
    await expect(page.getByRole('link', { name: 'Library', exact: true })).toBeVisible()
  }
})
