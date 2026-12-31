import { createHash } from 'node:crypto'
import { expect, type Page, test } from '@playwright/test'
import { audioMode, begin, choose, wav, word } from './helpers'

const describe = (file: string, data: Buffer) => ({
  file: `stories/${file}`,
  size: data.length,
  sha256: createHash('sha256').update(data).digest('hex'),
})

/** Publishes two stories, the first with a recording. Pictures wait while `held` is set. */
async function publish(page: Page, state: { held?: Promise<void>; damaged?: boolean } = {}) {
  const jpeg = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 40
      const context = canvas.getContext('2d') as CanvasRenderingContext2D
      context.fillStyle = 'rgb(230, 120, 30)'
      context.fillRect(0, 0, 40, 40)
      return canvas.toDataURL('image/jpeg').split(',')[1] as string
    }),
    'base64',
  )
  const files = new Map<string, Buffer>([['cover.jpg', jpeg]])
  const cover = { ...describe('cover.jpg', jpeg), width: 40, height: 40 }
  const sound = wav(9)
  files.set('gato.mp3', sound)
  const link = 'https://example.org/story'
  const voice = {
    name: 'Dora Reader',
    license: 'CC BY 3.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/3.0/',
    url: link,
    cues: [
      { start: 2, end: 5 },
      { start: 5, end: 9 },
    ],
  }
  const stories = ['El gato', 'La vaca'].map((title, i) => {
    const id = `000${i + 1}`
    const data = Buffer.from(
      JSON.stringify({
        title,
        pages: [
          { text: `${title} duerme.`, english: 'It sleeps.' },
          { text: 'Come mucho.', english: 'It eats a lot.' },
        ],
        credit: {
          text: 'Ana Writer',
          pictures: 'Ben Painter',
          translation: 'Carla Translator',
          license: 'CC BY 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
          project: 'African Storybook',
          url: link,
        },
        ...(i === 0 && { voice }),
      }),
    )
    files.set(`${id}.json`, data)
    return {
      id,
      title,
      english: i ? 'The cow' : 'The cat',
      level: i + 1,
      pages: 2,
      author: 'Ana Writer',
      cover,
      ...(i === 0 && { audio: describe('gato.mp3', sound) }),
      ...describe(`${id}.json`, data),
    }
  })
  files.set('es.json', Buffer.from(JSON.stringify({ format: 1, stories })))
  files.set('cs.json', Buffer.from(JSON.stringify({ format: 1, stories: [] })))
  await page.route('https://andrics.github.io/Dogear/stories/**', async (route) => {
    const name = route.request().url().split('/').pop() ?? ''
    const file = files.get(name)
    if (!file) return route.fulfill({ status: 404 })
    if (name.startsWith('000')) await state.held
    const body = Buffer.from(file)
    if (state.damaged && name.startsWith('000')) body[20] = (body[20] as number) ^ 1
    await route.fulfill({ body, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
}

test('downloads a story, reads it with its English, and names who made it', async ({
  page,
  context,
}) => {
  await begin(page)
  let release = () => {}
  await publish(page, {
    held: new Promise((done) => {
      release = done
    }),
  })
  await page.getByRole('link', { name: 'Easy stories' }).click()
  const row = page.getByRole('listitem').filter({ hasText: 'The cat, by Ana Writer' })
  await row.getByRole('button', { name: 'Download the story El gato' }).click()
  await expect(
    row.getByRole('progressbar', { name: 'Downloading the story El gato' }),
  ).toBeVisible()
  release()
  await expect(page.getByText('El gato is in your library')).toBeVisible()

  // From here on it's on the device.
  await context.setOffline(true)
  await row.getByRole('link', { name: 'Read El gato' }).click()
  await word(page, 'duerme').click()
  await page.getByRole('button', { name: 'Translate sentence' }).click()
  await expect(page.getByText('It sleeps.')).toBeVisible()
  const credit = page.locator('.story-credit')
  await expect(credit).toContainText(
    'Written by Ana Writer. Translated by Carla Translator. Picture by Ben Painter.',
  )
  await expect(credit.getByRole('link', { name: 'CC BY 4.0' })).toBeVisible()

  await page.goto('/#/library')
  const lesson = page.getByRole('listitem').filter({ hasText: 'El gato' })
  await expect(lesson.locator('.thumb img')).toBeVisible()
})

test('adds the recording of a story later, and names who is heard', async ({ page, context }) => {
  await begin(page)
  await publish(page)
  await page.goto('/#/stories')
  await page.getByRole('button', { name: 'Download the story El gato' }).click()
  await page.getByRole('link', { name: 'Read El gato' }).click()
  await expect(page.locator('.story-credit')).not.toContainText('Read by')

  await page.goto('/#/stories')
  await expect(page.getByRole('button', { name: /recording.*La vaca/ })).toHaveCount(0)
  await page.getByRole('button', { name: /^Add recording .*El gato$/ }).click()
  await expect(page.getByText('El gato has its recording')).toBeVisible()
  await expect(page.getByRole('button', { name: /recording/ })).toHaveCount(0)

  await context.setOffline(true)
  await page.getByRole('link', { name: 'Read El gato' }).click()
  await expect(page.locator('.story-credit')).toContainText(
    'Read by Dora Reader. Recording from Global Storybooks, under CC BY 3.0',
  )
  await audioMode(page)
  await page.getByRole('button', { name: 'Next line' }).click()
  await expect(page.locator('.room [aria-current]')).toHaveText('El gato duerme.')
  await word(page, 'duerme').click()
  await page.getByRole('button', { name: 'Translate sentence' }).click()
  await expect(page.getByText('It sleeps.')).toBeVisible()
})

test('downloads a story with its recording at once', async ({ page }) => {
  await begin(page)
  await publish(page)
  await page.goto('/#/stories')
  const row = page.getByRole('listitem').filter({ hasText: 'The cat, by Ana Writer' })
  await row.getByRole('button', { name: /^With recording/ }).click()
  await expect(row.getByRole('link', { name: 'Read El gato' })).toBeVisible()
  await expect(row.getByRole('button')).toHaveCount(0)
  await row.getByRole('link').click()
  await expect(page.locator('.story-credit')).toContainText('Read by Dora Reader')
})

test("never offers to replace a person's own recording", async ({ page }) => {
  await begin(page)
  await publish(page)
  await page.goto('/#/stories')
  const row = page.getByRole('listitem').filter({ hasText: 'The cat, by Ana Writer' })
  await row.getByRole('button', { name: 'Download the story El gato' }).click()
  await expect(row.getByRole('button', { name: /^Add recording/ })).toBeVisible()
  await page.goto('/#/library')
  await page.getByLabel('Options for El gato').click()
  await choose(page, 'Add audio', { name: 'mine.wav', mimeType: 'audio/wav', buffer: wav(3) })
  await expect(page.getByText('Audio added')).toBeVisible()
  await page.goto('/#/stories')
  await expect(row.getByRole('link', { name: 'Read El gato' })).toBeVisible()
  await expect(row.getByRole('button')).toHaveCount(0)
})

test('downloads all stories at once, and one again after it was deleted', async ({ page }) => {
  await begin(page)
  await publish(page)
  await page.goto('/#/stories')
  await page.getByRole('button', { name: /^Download all 2/ }).click()
  await expect(page.getByText('The stories are in your library')).toBeVisible()
  await expect(page.getByRole('link', { name: /^Read / })).toHaveCount(2)

  await page.goto('/#/library')
  await page.getByLabel('Options for El gato').click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByLabel('Options for El gato')).toHaveCount(0)
  await page.goto('/#/stories')
  await page.getByRole('button', { name: 'Download the story El gato' }).click()
  await expect(page.getByRole('link', { name: 'Read El gato' })).toBeVisible()
})

test('refuses a damaged story, and says when there are none or no connection', async ({ page }) => {
  await begin(page)
  await publish(page, { damaged: true })
  await page.goto('/#/stories')
  await page.getByRole('button', { name: 'Download the story El gato' }).click()
  await expect(page.getByText("The download didn't arrive in one piece. Try again.")).toBeVisible()
  await expect(page.getByRole('link', { name: 'Read El gato' })).toHaveCount(0)

  await page.getByLabel("Language you're learning").selectOption('cs')
  await expect(page.getByRole('heading', { name: 'No Czech stories yet' })).toBeVisible()
  await page.getByLabel("Language you're learning").selectOption('fr')
  await expect(page.getByText("The stories can't be reached right now.")).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})
