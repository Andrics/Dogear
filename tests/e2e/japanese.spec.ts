import { createHash } from 'node:crypto'
import { expect, type Page, test } from '@playwright/test'
import { ENGINE } from '../../src/lib/splitpack'
import { begin, counts, lessonInfo, row, word } from './helpers'

const TEXT = '私は寿司を食べました。'
const pack = Buffer.from('Stands in for the real splitter')

// The real one is tried out where it is packed, and in the Android app. This one only knows the
// sentence above, and finds nothing else.
const worker = (broken: boolean) => `
  const known = ${JSON.stringify({
    [TEXT]: [
      { text: '私', ruby: [['私', 'わたし']], romaji: 'watashi' },
      { text: 'は', romaji: 'wa' },
      { text: '寿司', ruby: [['寿司', 'すし']], romaji: 'sushi' },
      { text: 'を', romaji: 'o' },
      { text: '食べました', ruby: [['食', 'た'], ['べました']], romaji: 'tabemashita' },
      { text: '。' },
    ],
  })}
  onmessage = ({ data }) => postMessage(${broken}
    ? { error: 'Out of memory' }
    : { words: (data.sentences ?? []).map((s) => known[s] ?? [{ text: s }]) })
`

async function publish(page: Page, broken = false) {
  const headers = { 'Access-Control-Allow-Origin': '*' }
  const splitter = {
    lang: 'ja',
    file: 'ja-words.dogear',
    engine: ENGINE,
    size: pack.length,
    sha256: createHash('sha256').update(pack).digest('hex'),
  }
  await page.route('https://andrics.github.io/Dogear/catalog.json', (route) =>
    route.fulfill({ headers, json: { format: 1, dictionaries: [], splitters: [splitter] } }),
  )
  await page.route('https://andrics.github.io/Dogear/ja-words.dogear', (route) =>
    route.fulfill({ headers, body: pack }),
  )
  await page.route('**/splitter.worker*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: worker(broken) }),
  )
}

async function addLesson(page: Page) {
  await page.goto('/#/import')
  await page.getByRole('textbox', { name: 'Title' }).fill('ご飯')
  await page.getByRole('textbox', { name: /^Text/ }).fill(TEXT)
  await page.getByRole('button', { name: 'Add and read' }).click()
  await expect(page.locator('.text')).toContainText('寿司')
}

const showReadings = async (page: Page, readings: string) => {
  await page.getByRole('button', { name: 'Reader options' }).click()
  await page.getByLabel('Readings above words').selectOption(readings)
}
const download = (page: Page) =>
  page.getByRole('button', { name: 'Download the Japanese word splitter' })
const above = (page: Page) => page.locator('.text rt')

test('shows furigana or romaji, and keeps the color of saved words', async ({ page }) => {
  await begin(page, '日本語')
  await publish(page)
  await addLesson(page)
  // Saved while the word is still in pieces.
  await word(page, '食').click()
  await page.getByLabel('Meaning').fill('to eat')
  await page.getByLabel('Meaning').press('Enter')
  await expect(word(page, '食')).toHaveClass(/s1/)
  await page.getByRole('button', { name: 'Close' }).click()

  await showReadings(page, 'Furigana')
  await expect(above(page)).toHaveCount(0)
  await download(page).click()
  await expect(above(page)).toHaveText(['わたし', 'すし', 'た'])

  const eat = page.locator('.text [data-t]').filter({ hasText: 'べました' })
  await expect(eat).toHaveCount(1)
  await expect(eat).toHaveClass(/s1/)
  await eat.click()
  await expect(page.getByLabel('Meaning')).toHaveValue('to eat')
  await page.getByRole('button', { name: 'Close' }).click()

  await showReadings(page, 'Romaji')
  await expect(above(page)).toHaveText(['watashi', 'wa', 'sushi', 'o', 'tabemashita'])

  // The choice and the words stay after a restart, and the library counts whole words.
  await page.reload()
  await expect(above(page)).toHaveCount(5)
  await page.goto('/#/library')
  await expect.poll(() => counts(row(page, 'ご飯'))).toEqual([0, 1, 4])
  await lessonInfo(page, 'ご飯')
  await expect.poll(() => counts(page.locator('main'))).toEqual([0, 1, 4])
  await page.goto('/#/library')

  // Without the download, the lesson is as it was, and so is the saved word.
  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Remove the Japanese word splitter' }).click()
  await expect(download(page)).toBeVisible()
  await page.goto('/#/library')
  await page.getByRole('link', { name: 'ご飯' }).click()
  await expect(word(page, '食')).toHaveClass(/s1/)
  await expect(above(page)).toHaveCount(0)
})

test('a review shows readings only with the answer', async ({ page }) => {
  await begin(page, '日本語')
  await publish(page)
  await addLesson(page)
  await showReadings(page, 'Furigana')
  await download(page).click()
  await expect(above(page)).toHaveCount(3)
  await page.locator('.text [data-t]').filter({ hasText: '寿司' }).click()
  await page.getByLabel('Meaning').fill('sushi')
  await page.getByLabel('Meaning').press('Enter')
  await page.goto('/#/review')
  // After a restart the words of the sentence have to come from storage.
  await page.reload()
  await page.getByRole('button', { name: 'Practise ahead' }).click()
  await expect(page.locator('.card h1')).toContainText('寿司')
  await expect(page.locator('.card rt')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(page.locator('.card h1 rt')).toHaveText(['すし'])
  await expect(page.locator('.context rt')).toHaveText(['わたし', 'すし', 'た'])
  await expect(page.locator('.context mark')).toContainText('寿司')
})

test('a device where it fails still shows the lesson, and stops trying', async ({ page }) => {
  await begin(page, '日本語')
  await publish(page, true)
  await addLesson(page)
  await showReadings(page, 'Furigana')
  await download(page).click()
  await expect(page.getByText('Out of memory')).toBeVisible()
  await expect(word(page, '寿司')).toBeVisible()
  await page.reload()
  await expect(word(page, '寿司')).toBeVisible()
  await page.goto('/#/settings')
  const section = page.getByRole('region', { name: 'Japanese', exact: true })
  await expect(section.getByText(/couldn't start on this device/)).toBeVisible()
  await expect(section.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('nothing about Japanese shows while learning another language', async ({ page }) => {
  await begin(page)
  await page.getByRole('link', { name: 'La página doblada' }).click()
  await page.getByRole('button', { name: 'Reader options' }).click()
  await expect(page.getByLabel('Start new words at 1')).toBeVisible()
  await expect(page.getByLabel('Readings above words')).toHaveCount(0)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Backup' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Japanese', exact: true })).toHaveCount(0)
})

test('the page with a video shows readings too', async ({ page }) => {
  await begin(page, '日本語')
  await publish(page)
  await addLesson(page)
  await page.goto(page.url().replace('#/read/', '#/watch/'))
  await expect(page.locator('.lines')).toContainText('寿司')
  await page.getByLabel('Readings').selectOption('furigana')
  await download(page).click()
  await expect(page.locator('.lines rt')).toHaveText(['わたし', 'すし', 'た'])
})
