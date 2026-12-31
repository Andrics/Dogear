import { createHash } from 'node:crypto'
import { expect, type FileChooser, type Locator, type Page } from '@playwright/test'
import { ENGINE } from '../../src/lib/splitpack'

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

export const STORY = 'La página doblada'

export async function openStory(page: Page) {
  await page.getByRole('link', { name: STORY }).click()
  await expect(page.locator('.text')).toContainText('Todos los sábados')
}

/** How many words of a lesson are known, seen and unknown, in the library or on its own page. */
export const counts = async (within: Locator) =>
  (await within.getByLabel('Words in this lesson').locator('dd').allTextContents()).map((n) =>
    Number(n.replace(/\D/g, '')),
  )

export const row = (page: Page, title: string) => page.locator('.lesson').filter({ hasText: title })

export async function lessonInfo(page: Page, title: string) {
  await page.getByLabel(`Options for ${title}`).click()
  await page.getByRole('button', { name: 'Lesson info' }).click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
}

export const word = (page: Page, text: string) =>
  page
    .locator('.text [data-t]')
    .filter({ hasText: new RegExp(`^${text}$`) })
    .first()

/** A row in the list of saved words, with its meaning in it. */
export const savedWord = (page: Page, text: string) =>
  page
    .locator('.word-list li')
    .filter({ has: page.locator('strong', { hasText: new RegExp(`^${text}$`) }) })

/** Opens the player of a lesson with a recording, with every control. */
export async function audioMode(page: Page) {
  await page.getByRole('button', { name: 'Listen' }).click()
  await page.getByRole('button', { name: 'Audio mode' }).click()
}

/** A recording that is silent, or has a tone from a moment on. */
export function wav(seconds: number, tone?: { hz: number; from?: number }): Buffer {
  const rate = 8000
  const data = Buffer.alloc(rate * seconds, 128)
  for (let i = (tone?.from ?? 0) * rate; tone && i < data.length; i++) {
    data[i] = 128 + Math.round(60 * Math.sin((2 * Math.PI * tone.hz * i) / rate))
  }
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

const RED = [230, 30, 30]
const BLUE = [30, 30, 230]

/** A wide picture, red on the left half and blue on the right. */
async function halves(page: Page): Promise<Buffer> {
  const data = await page.evaluate(
    ([red, blue]) => {
      const canvas = document.createElement('canvas')
      canvas.width = 2000
      canvas.height = 1000
      const context = canvas.getContext('2d') as CanvasRenderingContext2D
      context.fillStyle = `rgb(${red})`
      context.fillRect(0, 0, 1000, 1000)
      context.fillStyle = `rgb(${blue})`
      context.fillRect(1000, 0, 1000, 1000)
      return canvas.toDataURL('image/png').split(',')[1] as string
    },
    [RED.join(), BLUE.join()],
  )
  return Buffer.from(data, 'base64')
}

/** Opens the picture page from the library. */
export async function editPicture(page: Page, item: 'Add a picture' | 'Change picture') {
  await page.getByLabel(`Options for ${STORY}`).click()
  await page.getByRole('button', { name: item }).click()
  await expect(page.getByRole('heading', { name: 'Lesson picture' })).toBeVisible()
}

export async function choosePicture(page: Page) {
  const buffer = await halves(page)
  await page
    .getByLabel('Picture file')
    .setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer })
  await expect(page.locator('.crop')).toBeVisible()
}

/** Gives the starter story a picture. */
export async function addPicture(page: Page) {
  await editPicture(page, 'Add a picture')
  await choosePicture(page)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Picture saved')).toBeVisible()
}

/**
 * Offers a Japanese word splitter that only knows these sentences, and finds nothing in others.
 * Without any it can't start. The real one is tried out where it is packed, and in the Android app.
 */
export async function publishSplitter(page: Page, known: Record<string, object[]> | null) {
  const headers = { 'Access-Control-Allow-Origin': '*' }
  const pack = Buffer.from('Stands in for the real splitter')
  const splitter = {
    lang: 'ja',
    file: 'ja-words.dogear',
    engine: ENGINE,
    size: pack.length,
    sha256: createHash('sha256').update(pack).digest('hex'),
  }
  const worker = `
    const known = ${JSON.stringify(known)}
    onmessage = ({ data }) => postMessage(known
      ? { words: (data.sentences ?? []).map((s) => known[s] ?? [{ text: s }]) }
      : { error: 'Out of memory' })
  `
  await page.route('https://andrics.github.io/Dogear/catalog.json', (route) =>
    route.fulfill({ headers, json: { format: 1, dictionaries: [], splitters: [splitter] } }),
  )
  await page.route('https://andrics.github.io/Dogear/ja-words.dogear', (route) =>
    route.fulfill({ headers, body: pack }),
  )
  await page.route('**/splitter.worker*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: worker }),
  )
}

/** The page changes at once, and what was chosen is stored a moment later. Poll it before a reload. */
export const storedSettings = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const open = indexedDB.open('dogear')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const get = open.result.transaction('meta').objectStore('meta').get('settings')
          get.onerror = () => reject(get.error)
          get.onsuccess = () => {
            open.result.close()
            resolve(get.result?.value)
          }
        }
      }),
  )
