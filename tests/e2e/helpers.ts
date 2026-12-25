import { expect, type FileChooser, type Page } from '@playwright/test'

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

/** A silent recording. */
export function wav(seconds: number): Buffer {
  const rate = 8000
  const data = Buffer.alloc(rate * seconds, 128)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate, 28)
  head.writeUInt16LE(1, 32)
  head.writeUInt16LE(8, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

/** Presses a button that asks for a file, and gives it one. */
export async function choose(
  page: Page,
  button: string,
  file: Parameters<FileChooser['setFiles']>[0],
) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: button, exact: true }).click()
  await (await chooser).setFiles(file)
}

/** The browser's own file chooser can't be driven, so this stands in for it with a real file. */
export async function putVideo(page: Page, name: string, content: Buffer) {
  await page.addInitScript((file) => {
    Object.assign(window, {
      showOpenFilePicker: async () => [
        await (await navigator.storage.getDirectory()).getFileHandle(file),
      ],
    })
  }, name)
  await page.goto('/')
  await page.evaluate(
    async ([file, data]) => {
      const root = await navigator.storage.getDirectory()
      const writer = await (await root.getFileHandle(file, { create: true })).createWritable()
      await writer.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))
      await writer.close()
    },
    [name, content.toString('base64')] as const,
  )
}
