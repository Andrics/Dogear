import { expect, type Page, test } from '@playwright/test'
import { begin, counts, row, word } from './helpers'

async function addLesson(page: Page, title: string, text: string) {
  await page.goto('/#/import')
  await page.getByRole('textbox', { name: 'Title' }).fill(title)
  await page.getByRole('textbox', { name: /^Text/ }).fill(text)
  await page.getByRole('button', { name: 'Add and read' }).click()
  await expect(page.locator('.text [data-t]').first()).toBeVisible()
}

const choose = async (page: Page, option: string, value: string) => {
  await page.getByRole('button', { name: 'Reader options' }).click()
  await page.getByLabel(option).selectOption({ label: value })
  await page.keyboard.press('Escape')
}
/** The page changes at once, and what was chosen is stored a moment later. */
const stored = (page: Page, characters: string) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const open = indexedDB.open('dogear')
            open.onerror = () => reject(open.error)
            open.onsuccess = () => {
              const get = open.result.transaction('meta').objectStore('meta').get('settings')
              get.onerror = () => reject(get.error)
              get.onsuccess = () => {
                open.result.close()
                resolve(get.result?.value.characters)
              }
            }
          }),
      ),
    )
    .toBe(characters)
const above = (page: Page) => page.locator('.text rt')

test('shows both kinds of characters with pinyin or zhuyin, and knows words in both', async ({
  page,
}) => {
  await begin(page, '中文')
  await addLesson(page, '学生', '学生喜欢音乐。')
  await expect(above(page)).toHaveCount(0)
  await word(page, '学生').click()
  await page.getByLabel('Meaning').fill('student')
  await page.getByLabel('Meaning').press('Enter')
  await page.getByRole('button', { name: 'Close' }).click()

  await choose(page, 'Readings above words', 'Pinyin')
  await expect(above(page)).toHaveText(['xué', 'shēng', 'xǐ', 'huan', 'yīn', 'yuè'])
  await choose(page, 'Characters', 'Traditional (繁體)')
  await expect(page.getByRole('heading', { name: '學生' })).toBeVisible()
  await choose(page, 'Readings above words', 'None')
  await expect(page.locator('.text')).toHaveText('學生喜歡音樂。')
  await choose(page, 'Readings above words', 'Zhuyin (Taiwan)')
  await expect(above(page).first()).toHaveText('ㄒㄩㄝˊ')

  // It is still the word that was saved, in this lesson and in one written the other way.
  const student = page.locator('.text [data-t]').first()
  await expect(student).toHaveClass(/s1/)
  await addLesson(page, '老師', '他是學生。')
  const same = page.locator('.text [data-t]').filter({ hasText: '學' })
  await expect(same).toHaveClass(/s1/)
  await same.click()
  await expect(page.getByLabel('Meaning')).toHaveValue('student')
  await page.getByRole('button', { name: 'Getting there' }).click()
  await page.getByRole('button', { name: 'Close' }).click()
  await choose(page, 'Characters', 'Simplified (简体)')
  await expect(page.getByRole('heading', { name: '老师' })).toBeVisible()

  // One word in the list, and the library counts it in both lessons.
  await stored(page, 'simplified')
  await page.reload()
  await expect(same.or(page.locator('.text [data-t]').filter({ hasText: '学' }))).toHaveClass(/s3/)
  await page.goto('/#/words')
  await expect(page.locator('.word-list li')).toHaveCount(1)
  await page.getByRole('searchbox').fill('學生')
  await expect(page.locator('.word-list strong')).toHaveText('学生')
  await page.goto('/#/library')
  expect((await counts(row(page, '老师')))[1]).toBe(1)
})

test('a review shows readings only with the answer', async ({ page }) => {
  await begin(page, '中文')
  await addLesson(page, '学生', '学生喜欢音乐。')
  await choose(page, 'Readings above words', 'Pinyin')
  await choose(page, 'Characters', 'Traditional (繁體)')
  await page.locator('.text [data-t]').filter({ hasText: '學' }).click()
  await page.getByLabel('Meaning').fill('student')
  await page.getByLabel('Meaning').press('Enter')
  await page.goto('/#/review')
  await page.getByRole('button', { name: 'Practise ahead' }).click()
  await expect(page.locator('.card h1')).toContainText('學生')
  await expect(page.locator('.card rt')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(page.locator('.card h1 rt')).toHaveText(['xué', 'shēng'])
  await expect(page.locator('.context rt')).toHaveCount(6)
})

test('nothing about Chinese shows while learning another language', async ({ page }) => {
  await begin(page)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Backup' })).toBeVisible()
  await expect(page.getByLabel('Characters')).toHaveCount(0)
  await page.getByLabel("Language you're learning").selectOption('zh')
  await expect(page.getByLabel('Characters')).toBeVisible()
  // That one is only in the reader's options.
  await expect(page.getByLabel('Readings above words')).toHaveCount(0)
})
