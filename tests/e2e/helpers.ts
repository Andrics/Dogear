import { expect, type Page } from '@playwright/test'

/** Stands in for the dictionary and translation services, so tests never use the network. */
export async function mockServices(page: Page) {
  await page.route('https://en.wiktionary.org/**', (route) => {
    const word = decodeURIComponent(route.request().url().split('/').pop() ?? '')
    if (word !== 'mercado') return route.fulfill({ status: 404, json: {} })
    return route.fulfill({
      json: {
        es: [{ partOfSpeech: 'Noun', definitions: [{ definition: '<a href="/x">market</a>' }] }],
      },
    })
  })
  await page.route('https://andrics.github.io/**', (route) => route.fulfill({ status: 404 }))
  await page.route('https://api.mymemory.translated.net/**', (route) =>
    route.fulfill({
      json: { responseStatus: 200, responseData: { translatedText: 'A translation' } },
    }),
  )
}

export async function begin(page: Page, name = 'Español') {
  await mockServices(page)
  await page.goto('/')
  await page.getByRole('button', { name }).click()
  await expect(page.getByRole('heading', { name: /library/ })).toBeVisible()
}

export async function openStory(page: Page) {
  await page.getByRole('link', { name: 'La página doblada' }).click()
  await expect(page.locator('.text')).toContainText('Todos los sábados')
}

export const word = (page: Page, text: string) =>
  page
    .locator('.text [data-t]')
    .filter({ hasText: new RegExp(`^${text}$`) })
    .first()
