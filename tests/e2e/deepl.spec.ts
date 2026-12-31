import { expect, test } from '@playwright/test'
import { begin, openStory, word } from './helpers'

const KEY = '00000000-test-0000-0000-000000000000:fx'

test('a browser says why it cannot use DeepL, and has no field for a key', async ({ page }) => {
  await begin(page)
  await page.goto('/#/settings')
  await expect(page.getByText(/no safe place for a key/)).toBeVisible()
  await expect(page.getByLabel('DeepL API key')).toHaveCount(0)
})

test('the apps translate with DeepL, and the page keeps nothing of the key', async ({ page }) => {
  // Stands in for the part of the desktop app that keeps the key.
  await page.addInitScript(() => {
    let kept = false
    Object.assign(window, {
      dogearDeepL: {
        saved: async () => kept,
        save: async (key: string) => {
          if (!key.endsWith(':fx')) return { problem: 'key' }
          kept = true
          return { text: 'Hello' }
        },
        remove: async () => {
          kept = false
        },
        translate: async (what: { from: string; to: string }) => ({
          text: `${what.from} ${what.to}`,
        }),
      },
    })
  })
  await begin(page)
  await page.goto('/#/settings')
  const field = page.getByLabel('DeepL API key')
  await field.fill('wrong-key')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/didn't accept this key/)).toBeVisible()
  await field.fill(KEY)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Remove the key' })).toBeVisible()

  await page.goto('/#/library')
  await openStory(page)
  await word(page, 'libro').click()
  await page.getByRole('button', { name: 'Translate', exact: true }).click()
  await expect(page.getByRole('button', { name: 'ES EN-US' })).toBeVisible()

  // Nothing the page stores, and no backup, has the key in it.
  const stored = await page.evaluate(async () => {
    const found: unknown[] = [{ ...localStorage }, { ...sessionStorage }]
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const request = indexedDB.open(name as string)
        request.onsuccess = () => resolve(request.result)
      })
      for (const table of db.objectStoreNames) {
        found.push(
          await new Promise((resolve) => {
            const request = db.transaction(table).objectStore(table).getAll()
            request.onsuccess = () => resolve(request.result)
          }),
        )
      }
      db.close()
    }
    return JSON.stringify(found)
  })
  expect(stored).toContain('settings')
  expect(stored).not.toContain(KEY.slice(0, 13))

  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Remove the key' }).click()
  await expect(field).toHaveValue('')
})

test('says when DeepL lacks a language and another service translates', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      dogearDeepL: { saved: async () => true, translate: async () => ({ problem: 'language' }) },
    })
  })
  await begin(page)
  await openStory(page)
  await word(page, 'libro').click()
  await page.getByRole('button', { name: 'Translate', exact: true }).click()
  await expect(page.getByRole('button', { name: 'A translation' })).toBeVisible()
  await expect(
    page.getByText("DeepL can't translate Spanish into English, so MyMemory did."),
  ).toBeVisible()
})
