import { expect, type Page, test } from '@playwright/test'
import { begin } from './helpers'

/** Stands in for the part of the Windows app that finds, downloads and installs updates. */
async function installedApp(page: Page, version: string | null) {
  await page.addInitScript((version) => {
    const calls: string[] = []
    let progress = (_received: number) => {}
    let finish = (_answer: object) => {}
    Object.assign(window, {
      calls,
      arrive: (received: number) => progress(received),
      finish: (answer: object) => finish(answer),
      dogearUpdates: {
        current: async () => '0.6.0',
        check: async () => {
          calls.push('check')
          return (
            version && {
              version,
              size: 113e6,
              changelog: [
                { version, changes: ['Newest change', 'Another change'] },
                { version: '0.6.5', changes: ['A change in a skipped version'] },
                { version: '0.6.0', changes: ['Something they already have'] },
              ],
            }
          )
        },
        download: (onProgress: typeof progress) => {
          calls.push('download')
          progress = onProgress
          return new Promise((resolve) => {
            finish = resolve
          })
        },
        cancel: async () => finish({ problem: 'cancelled' }),
        install: async () => {
          calls.push('install')
          return {}
        },
      },
    })
  }, version)
}

type Stub = { calls: string[]; arrive(received: number): void; finish(answer: object): void }
const calls = (page: Page) => page.evaluate(() => (window as unknown as Stub).calls)
const arrive = (page: Page, received: number) =>
  page.evaluate((n) => (window as unknown as Stub).arrive(n), received)
const finish = (page: Page, answer: object) =>
  page.evaluate((a) => (window as unknown as Stub).finish(a), answer)

/** Waits until a setting is on the disk. Reloading sooner would lose it. */
const kept = (page: Page, name: string, value: unknown) =>
  expect
    .poll(() =>
      page.evaluate(
        (name) =>
          new Promise((resolve) => {
            const opening = indexedDB.open('dogear')
            opening.onsuccess = () => {
              const db = opening.result
              const reading = db.transaction('meta').objectStore('meta').get('settings')
              reading.onsuccess = () => {
                db.close()
                resolve(reading.result?.value[name])
              }
            }
          }),
        name,
      ),
    )
    .toBe(value)

test('a newer version is offered, downloaded and installed, each only when asked', async ({
  page,
}) => {
  await installedApp(page, '0.7.0')
  await begin(page)
  const notice = page.getByRole('complementary', { name: 'Update' })
  await expect(notice).toContainText('Dogear 0.7.0 is out')
  await expect(notice.getByText('Newest change')).toBeHidden()
  await notice.getByText("What's new").click()
  await expect(notice.getByRole('listitem')).toHaveText([
    'Newest change',
    'Another change',
    'A change in a skipped version',
  ])
  await expect(notice.getByRole('link', { name: 'This version on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/Andrics/Dogear/releases/tag/v0.7.0',
  )
  expect(await calls(page)).toEqual(['check'])

  const download = notice.getByRole('button', { name: 'Download (113 MB)' })
  await download.click()
  await arrive(page, 40e6)
  await expect(notice).toContainText('40 MB of 113 MB')
  await expect(notice.getByRole('progressbar', { name: 'Downloading Dogear 0.7.0' })).toBeVisible()
  await notice.getByRole('button', { name: 'Cancel' }).click()
  await expect(download).toBeVisible()

  await download.click()
  await finish(page, { problem: 'damaged' })
  await expect(page.getByText("The download didn't arrive in one piece")).toBeVisible()
  await download.click()
  await finish(page, {})
  const restart = notice.getByRole('button', { name: 'Restart and update' })
  await expect(restart).toBeEnabled()
  expect(await calls(page)).not.toContain('install')
  await restart.click()
  await expect(restart).toBeDisabled()
  expect(await calls(page)).toContain('install')
})

test('a closed notice stays closed, and Settings still has the update', async ({ page }) => {
  await installedApp(page, '0.7.0')
  await begin(page)
  const notice = page.getByRole('complementary', { name: 'Update' })
  await notice.getByRole('button', { name: 'Not now' }).click()
  await expect(notice).toHaveCount(0)
  await kept(page, 'skippedVersion', '0.7.0')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Spanish library' })).toBeVisible()
  await expect.poll(() => calls(page)).toEqual(['check'])
  await expect(notice).toHaveCount(0)
  await page.goto('/#/settings')
  const updates = page.getByRole('region', { name: 'Updates' })
  await expect(updates).toContainText('You have Dogear 0.6.0, and 0.7.0 is out')
  await expect(updates.getByRole('button', { name: /^Download/ })).toBeVisible()
})

test('looking for updates can be left to the person', async ({ page }) => {
  await installedApp(page, null)
  await begin(page)
  await page.goto('/#/settings')
  const updates = page.getByRole('region', { name: 'Updates' })
  await updates.getByLabel(/Look for new versions/).uncheck()
  await kept(page, 'findUpdates', false)
  await page.reload()
  await expect(updates).toContainText('You have Dogear 0.6.0.')
  expect(await calls(page)).toEqual([])
  await updates.getByRole('button', { name: 'Check for updates' }).click()
  await expect(page.getByText('You have the latest version')).toBeVisible()
  expect(await calls(page)).toEqual(['check'])
})

test('a browser offers no updates', async ({ page }) => {
  await begin(page)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'About' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Updates' })).toHaveCount(0)
})
