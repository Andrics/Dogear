import { createHash } from 'node:crypto'
import { expect, type Page, test } from '@playwright/test'
import { audioMode, begin, wav } from './helpers'

const ARCHIVE = 'https://archive.org/download/libro_librivox/'
const headers = { 'Access-Control-Allow-Origin': '*' }

/** Publishes a book with two chapters, whose sound is at the Internet Archive. */
async function publish(page: Page, state: { refuse: number }) {
  const files = new Map<string, Buffer>()
  const sound = wav(9)
  const free = {
    license: 'Public domain',
    licenseUrl: 'https://creativecommons.org/publicdomain/mark/1.0/',
  }
  const chapters = ['La casa', 'El mar'].map((title, i) => {
    const data = Buffer.from(
      JSON.stringify({
        title,
        pages: [{ text: 'La puerta está abierta.\nNadie contesta.' }, { text: 'Anochece.' }],
        credit: {
          text: 'Ana Autora',
          project: 'Project Gutenberg',
          url: 'https://www.gutenberg.org/ebooks/1',
          ...free,
        },
        voice: {
          name: 'Ben Lector',
          project: 'LibriVox',
          url: 'https://archive.org/details/libro_librivox',
          ...free,
          cues: [0, 3, 6].map((start) => ({ start, end: start + 3 })),
        },
      }),
    )
    const file = `book-es-libro-00${i + 1}.json`
    files.set(file, data)
    return {
      id: `libro-00${i + 1}`,
      title,
      book: 'Libro viejo',
      place: i + 1,
      seconds: 9,
      // The Internet Archive made the file again since, so the size is a little off.
      sound: { url: `${ARCHIVE}libro_${i + 1}.mp3`, size: sound.length - 100 },
      file: `stories/${file}`,
      size: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
    }
  })
  const book = {
    id: 'libro',
    title: 'Libro viejo',
    english: 'Old Book',
    author: 'Ana Autora',
    reader: 'Ben Lector',
    year: 1880,
    chapters,
  }
  files.set('books-es.json', Buffer.from(JSON.stringify({ format: 1, books: [book] })))
  await page.route('https://andrics.github.io/Dogear/stories/**', (route) => {
    const body = files.get(route.request().url().split('/').pop() ?? '')
    return body ? route.fulfill({ body, headers }) : route.fulfill({ status: 404, headers })
  })
  await page.route(`${ARCHIVE}**`, (route) => {
    if (state.refuse-- > 0) return route.fulfill({ status: 503, headers })
    return route.fulfill({ body: sound, contentType: 'audio/mpeg', headers })
  })
}

test('downloads a chapter with its sound, and reads it in paragraphs', async ({ page }) => {
  // The servers there are often busy for a moment.
  await begin(page)
  await publish(page, { refuse: 1 })
  await page.getByRole('link', { name: 'Audiobooks' }).click()
  await expect(page.getByText('Old Book, by Ana Autora, 1880. Read by Ben Lector.')).toBeVisible()
  await page.getByText('Chapters', { exact: true }).click()
  await page.getByRole('button', { name: /^Download .*, La casa, Libro viejo$/ }).click()
  await page.getByRole('link', { name: 'Read La casa, Libro viejo' }).click()

  // Two sentences of one paragraph run on, though each has its own time.
  const paragraphs = page.locator('.text p')
  await expect(paragraphs).toHaveCount(2)
  await expect(paragraphs.first()).toHaveText('La puerta está abierta. Nadie contesta.')
  const credit = page.locator('.story-credit')
  await expect(credit).toContainText('Written by Ana Autora. From Project Gutenberg, in the public')
  await expect(credit).toContainText('Read by Ben Lector. Recording from LibriVox, in the public')
  await audioMode(page)
  await expect(page.locator('.spoken-text p')).toHaveCount(3)

  await page.goto('/#/library')
  await expect(page.getByText('Libro viejo')).toBeVisible()
})

test('downloads the rest of a book at once', async ({ page }) => {
  await begin(page)
  await publish(page, { refuse: 0 })
  await page.goto('/#/books')
  await page.getByRole('button', { name: /^Download all .*, Libro viejo$/ }).click()
  await page.getByText('Chapters', { exact: true }).click()
  await expect(page.getByRole('link', { name: /^Read .*, Libro viejo$/ })).toHaveCount(2)
  await expect(page.getByRole('button', { name: /^Download/ })).toHaveCount(0)
})

test('keeps nothing of a chapter whose sound is gone', async ({ page }) => {
  await begin(page)
  await publish(page, { refuse: 99 })
  await page.goto('/#/books')
  await page.getByText('Chapters', { exact: true }).click()
  await page.getByRole('button', { name: /^Download .*, El mar, Libro viejo$/ }).click()
  await expect(page.getByText("The recording can't be reached right now.")).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.getByRole('button', { name: /, El mar, Libro viejo$/ })).toBeVisible()
  await page.goto('/#/library')
  await expect(page.getByText('Libro viejo')).toHaveCount(0)
})

test('says so when a language has no audiobooks', async ({ page }) => {
  await begin(page, 'Turkish')
  await expect(page.getByRole('link', { name: 'Audiobooks' })).toHaveCount(0)
  await page.goto('/#/books')
  await expect(page.getByText('No Turkish audiobooks yet')).toBeVisible()
})
