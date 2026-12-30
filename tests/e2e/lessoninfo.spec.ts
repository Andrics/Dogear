import { expect, test } from '@playwright/test'
import { addPicture, begin, counts, lessonInfo, openStory, row, STORY, word } from './helpers'

test.beforeEach(({ page }) => {
  // Any uncaught error fails the test that caused it.
  page.on('pageerror', (error) => {
    throw error
  })
})

test('the library and the info page count the words of a lesson', async ({ page }, info) => {
  await begin(page)
  const [known, seen, unknown = 0] = await counts(row(page, STORY))
  expect([known, seen]).toEqual([0, 0])
  expect(unknown).toBeGreaterThan(50)

  await openStory(page)
  await expect(page.getByLabel('Words in this lesson')).toHaveCount(0)
  await word(page, 'mercado').click()
  await page.getByRole('button', { name: 'Known', exact: true }).click()
  await word(page, 'sábados').click()
  await expect(word(page, 'sábados')).toHaveClass(/s1/)
  await word(page, 'libro').click()
  await page.getByRole('button', { name: 'Ignored' }).click()
  await page.goto('/#/library')
  await expect.poll(() => counts(row(page, STORY))).toEqual([1, 1, unknown - 3])

  await addPicture(page)
  await page.screenshot({ path: info.outputPath('library.png') })
  await lessonInfo(page, STORY)
  const main = page.locator('main')
  await expect.poll(() => counts(main)).toEqual([1, 1, unknown - 3])
  await expect(main).toContainText(`${unknown} different, 1 of them ignored`)
  await expect(main).toContainText('Todos los sábados')
  await expect(main.locator('.thumb img')).toBeVisible()
  await page.screenshot({ path: info.outputPath('info.png'), fullPage: true })

  await page.getByRole('link', { name: 'Open lesson' }).click()
  await expect(page.locator('.text')).toContainText('Todos los sábados')
  await page.goBack()
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await expect(row(page, STORY)).toBeVisible()
})

test('large counts and long titles fit the screen', async ({ page }, info) => {
  await begin(page)
  // Books, and more lessons than most people have.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('dogear')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const change = request.result.transaction(['lessons', 'terms'], 'readwrite')
          const lessons = change.objectStore('lessons')
          const terms = change.objectStore('terms')
          const now = Date.now()
          for (let i = 0; i < 6000; i++) {
            const text = `palabra${i}`
            terms.put({
              ...{ id: `es|${text}`, lang: 'es', text, parts: [text], status: i % 2 ? 5 : 2 },
              ...{ meaning: 'x', note: '', context: '', createdAt: now, updatedAt: now, due: 1e14 },
            })
          }
          const vocab = Array.from({ length: 9000 }, (_, i) => `palabra${i}`)
          for (let i = 0; i < 300; i++) {
            lessons.put({
              ...{
                id: `book${i}`,
                lang: 'es',
                text: 'palabra '.repeat(5000),
                course: '',
                order: 0,
              },
              title: `Libro ${i} con un título bastante largo que no cabe en una sola línea`,
              ...{ createdAt: now - i, updatedAt: now, openedAt: 0, position: 0, furthest: 0 },
              ...{ finishedAt: 0, vocab, words: 123456, sentences: 1 },
            })
          }
          change.oncomplete = () => {
            request.result.close()
            resolve()
          }
          change.onerror = () => reject(change.error)
        }
      }),
  )
  await page.reload()
  const book = page.locator('.lesson').filter({ hasText: 'Libro 0 ' })
  await expect.poll(() => counts(book)).toEqual([3000, 3000, 3000])
  const wide = () =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  for (const width of [page.viewportSize()?.width ?? 412, 320]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await wide()).toBeLessThanOrEqual(0)
    await page.screenshot({ path: info.outputPath(`books-${width}.png`) })
  }
  await page.goto('/#/lesson/book0')
  await expect(page.locator('.preview')).toHaveText(/^(palabra ?)+…$/)
  expect(await wide()).toBeLessThanOrEqual(0)
  await page.screenshot({ path: info.outputPath('book-info.png') })
})
