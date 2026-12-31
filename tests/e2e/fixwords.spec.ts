import { expect, type Locator, type Page, test } from '@playwright/test'
import { ENGINE } from '../../src/lib/splitpack'
import { begin, counts, publishSplitter, row, word } from './helpers'

const FIRST = '東京都は大きい。'
const SECOND = '東京都に行く。'
const words = (...list: string[]) => list.map((text) => ({ text }))
const KNOWN = {
  [FIRST]: words('東京', '都', 'は', '大きい', '。'),
  [SECOND]: words('東京', '都', 'に', '行く', '。'),
}

async function addLesson(page: Page, title: string, text: string) {
  await page.goto('/#/import')
  await page.getByRole('textbox', { name: 'Title' }).fill(title)
  await page.getByRole('textbox', { name: /^Text/ }).fill(text)
  await page.getByRole('button', { name: 'Add and read' }).click()
  await expect(page.locator('.text')).toContainText(text)
}

/** Two lessons with 東京都 cut in two. The second one is open. */
async function start(page: Page) {
  await begin(page, '日本語')
  await publishSplitter(page, KNOWN)
  await page.goto('/#/settings')
  await page
    .getByRole('region', { name: 'Japanese', exact: true })
    .getByRole('button', { name: 'Download the Japanese word splitter' })
    .click()
  await expect(
    page.getByRole('button', { name: 'Remove the Japanese word splitter' }),
  ).toBeVisible()
  await addLesson(page, '一', FIRST)
  await expect(word(page, '東京')).toBeVisible()
  await addLesson(page, '二', SECOND)
  await expect(word(page, '東京')).toBeVisible()
}

const panel = (page: Page) => page.getByRole('complementary', { name: 'Selected word' })
const gap = (within: Locator, before: string, after: string) =>
  within.getByRole('button', { name: `Split between ${before} and ${after}` })

async function join(page: Page) {
  await word(page, '都').click()
  await panel(page).getByRole('button', { name: 'Join or split' }).click()
  await expect(gap(panel(page), '東', '京')).toHaveAttribute('aria-pressed', 'false')
  await expect(gap(panel(page), '京', '都')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(page).getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await gap(panel(page), '京', '都').click()
}
const save = (page: Page) => panel(page).getByRole('button', { name: 'Save', exact: true }).click()

/** Waits until something is stored, since a reload right after a tap would cut that off. */
const stored = (page: Page, table: string, text: string) =>
  expect
    .poll(() =>
      page.evaluate(
        (table) =>
          new Promise<string>((resolve) => {
            const opening = indexedDB.open('dogear')
            opening.onsuccess = () => {
              const db = opening.result
              const all = db.transaction(table).objectStore(table).getAll()
              all.onsuccess = () => {
                db.close()
                resolve(JSON.stringify(all.result))
              }
            }
          }),
        table,
      ),
    )
    .toContain(text)

/** Changes what this device has stored, as another version of the app would have. */
const edit = (page: Page, table: string, change: Record<string, unknown>) =>
  page.evaluate(
    ([table, change]) =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open('dogear')
        opening.onsuccess = () => {
          const db = opening.result
          const work = db.transaction(table, 'readwrite')
          const store = work.objectStore(table)
          const all = store.getAll()
          all.onsuccess = () => {
            for (const item of all.result) store.put({ ...item, ...change })
          }
          work.oncomplete = () => {
            db.close()
            resolve()
          }
          work.onerror = () => reject(work.error)
        }
      }),
    [table, change] as const,
  )

test('joins a word that was cut in two, in every lesson and for good', async ({ page }) => {
  await start(page)
  await join(page)
  await save(page)
  await expect(word(page, '東京都')).toHaveClass(/selected/)
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText('東京都')
  // The tap had saved 都, which turned out not to be a word here.
  await expect(panel(page).getByText('New word')).toBeVisible()
  await panel(page).getByLabel('Meaning').fill('Tokyo')
  await panel(page).getByLabel('Meaning').press('Enter')
  await expect(word(page, '東京都')).toHaveClass(/s1/)

  await stored(page, 'terms', 'Tokyo')
  await page.reload()
  await expect(word(page, '東京都')).toHaveClass(/s1/)
  await page.goto('/#/library')
  await expect.poll(() => counts(row(page, '一'))).toEqual([0, 1, 2])
  await expect.poll(() => counts(row(page, '二'))).toEqual([0, 1, 2])
  await page.getByRole('link', { name: '一' }).click()
  await expect(word(page, '東京都')).toHaveClass(/s1/)
  await page.goto('/#/words')
  await expect(page.locator('.word-list li')).toHaveCount(1)

  // Taking it back in Settings brings the pieces back, and keeps the saved word lit up.
  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Take back 東京都' }).click()
  await expect(page.getByRole('region', { name: 'Corrected words' })).toHaveCount(0)
  await page.goto('/#/library')
  await page.getByRole('link', { name: '一' }).click()
  await expect(word(page, '東京')).toHaveClass(/s1/)
  await expect(word(page, '都')).toHaveClass(/s1/)
})

test('undoes a correction at once, or from the word itself', async ({ page }) => {
  await start(page)
  await join(page)
  await save(page)
  await expect(word(page, '東京都')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(word(page, '都')).toHaveClass(/s1/)
  await expect(word(page, '東京都')).toHaveCount(0)

  await join(page)
  await save(page)
  await panel(page).getByRole('button', { name: 'Join or split' }).click()
  await panel(page).getByRole('button', { name: 'Take back my change' }).click()
  await expect(word(page, '東京')).toHaveClass(/selected/)
  await expect(word(page, '東京都')).toHaveCount(0)
})

test('changes a word in one sentence only', async ({ page }) => {
  await start(page)
  await join(page)
  await panel(page).getByLabel('Only in this sentence').check()
  await save(page)
  await expect(word(page, '東京都')).toBeVisible()
  await page.goto('/#/library')
  await page.getByRole('link', { name: '一' }).click()
  await expect(word(page, '都')).toBeVisible()
  await expect(word(page, '東京都')).toHaveCount(0)
})

test('splits a word in a language with spaces, and under a video', async ({ page }) => {
  await begin(page, 'Français')
  await addLesson(page, 'Un', 'Il vient aujourd’hui.')
  await word(page, 'aujourd’hui').click()
  await page.getByLabel('Meaning').fill('today')
  await page.getByLabel('Meaning').press('Enter')
  await page.goto(page.url().replace('#/read/', '#/watch/'))
  await word(page, 'aujourd’hui').click()
  await panel(page).getByRole('button', { name: 'Join or split' }).click()
  await gap(panel(page), '’', 'h').click()
  await save(page)
  await expect(word(page, 'aujourd’')).toHaveClass(/selected/)
  await expect(word(page, 'hui')).toBeVisible()
  // The word that was saved with a meaning is still there, over both.
  await expect(page.locator('.phrase.learning')).toHaveText('aujourd’hui')
})

test('an update never changes the words of a lesson without asking', async ({ page }) => {
  await start(page)
  // As if an older version had found these words.
  const old = [
    SECOND,
    words('東京都', 'に', '行', 'く', '。').map((t) => ({
      ...t,
      norm: t.text === '。' ? null : t.text,
    })),
  ]
  const lessonId = page.url().split('/').pop() as string
  await edit(page, 'splitLessons', { version: '0.0/0' })
  await page.evaluate(
    ([lessonId, sentences]) =>
      new Promise<void>((resolve) => {
        const opening = indexedDB.open('dogear')
        opening.onsuccess = () => {
          const db = opening.result
          const work = db.transaction('splitLessons', 'readwrite')
          work.objectStore('splitLessons').put({ lessonId, version: '0.0/0', sentences })
          work.oncomplete = () => {
            db.close()
            resolve()
          }
        }
      }),
    [lessonId, [old]] as const,
  )
  await edit(page, 'lessons', { split: '0.0/0' })
  await page.reload()
  await expect(word(page, '東京都')).toBeVisible()
  await expect(word(page, '行')).toBeVisible()

  await page.goto('/#/library')
  const notice = page.getByRole('complementary', { name: 'A newer way of finding words' })
  await expect(notice).toContainText('You have 2 lessons')
  await notice.getByRole('button', { name: 'Keep them as they are' }).click()
  await expect(notice).toHaveCount(0)
  await stored(page, 'meta', 'splitAgain":{')
  await page.reload()
  await expect(row(page, '二')).toBeVisible()
  await expect(notice).toHaveCount(0)
  await page.getByRole('link', { name: '二' }).click()
  await expect(word(page, '行')).toBeVisible()

  // A splitter that no longer fits this version doesn't change them either.
  await edit(page, 'splitters', { engine: '0.0' })
  await page.reload()
  await expect(word(page, '行')).toBeVisible()
  await edit(page, 'splitters', { engine: ENGINE })

  await page.goto('/#/settings')
  await page.reload()
  await page.getByRole('button', { name: 'Split them again' }).click()
  await page.goto('/#/library')
  await expect.poll(() => counts(row(page, '二'))).toEqual([0, 0, 4])
  await page.getByRole('link', { name: '二' }).click()
  await expect(word(page, '行く')).toBeVisible()
  await expect(word(page, '東京都')).toHaveCount(0)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Backup' })).toBeVisible()
  await expect(page.getByText('Lessons with older word splitting')).toHaveCount(0)
})
