import { expect, type Page, test } from '@playwright/test'
import { begin, mockServices, openStory } from './helpers'

interface Plan {
  reminder: { time: string; days: number[]; text: string } | null
  updates: boolean
  seen: string
  studied: string
}
type Stub = { plans: Plan[]; click(kind: string): void }

/** Stands in for the part of the apps that shows notifications. */
async function installedApp(page: Page, options: { allowed?: boolean; clicked?: string } = {}) {
  await page.addInitScript(({ allowed = true, clicked = null }) => {
    const plans: unknown[] = []
    let kind: string | null = clicked
    let tell = () => {}
    Object.assign(window, {
      plans,
      click(next: string) {
        kind = next
        tell()
      },
      dogearUpdates: {
        current: async () => '0.6.0',
        check: async () => ({ version: '0.7.0', size: 1e6, changelog: [] }),
      },
      dogearNotifications: {
        set: async (plan: unknown) => {
          plans.push(plan)
          return {}
        },
        example: async () => false,
        clicked: async () => {
          const last = kind
          kind = null
          return last
        },
        onClick: (listener: () => void) => {
          tell = listener
        },
        allowed: async () => allowed,
        allow: async () => allowed,
        openSettings: async () => {},
      },
    })
  }, options)
}

const plan = (page: Page) => page.evaluate(() => (window as unknown as Stub).plans.at(-1))
const settingsOf = (page: Page) => page.getByRole('region', { name: 'Notifications' })

test('a reminder follows the chosen time, days and words', async ({ page }) => {
  await installedApp(page)
  await begin(page)
  await expect.poll(() => plan(page)).toMatchObject({ reminder: null, updates: false })
  await page.goto('/#/settings')
  const settings = settingsOf(page)
  await settings.getByLabel(/Remind me to study/).check()
  await expect
    .poll(() => plan(page))
    .toMatchObject({
      reminder: { time: '19:00', days: [0, 1, 2, 3, 4, 5, 6], text: 'Time for some Spanish' },
      studied: '',
    })
  await settings.getByLabel('At', { exact: true }).fill('07:45')
  await settings.getByRole('button', { name: 'Sunday' }).click()
  await settings.getByLabel('What it says').fill('Café y un cuento')
  await expect
    .poll(() => plan(page))
    .toMatchObject({
      reminder: { time: '07:45', days: [1, 2, 3, 4, 5, 6], text: 'Café y un cuento' },
    })
  await settings.getByRole('button', { name: 'Show me one now' }).click()
  await expect(page.getByText("Windows didn't show it")).toBeVisible()

  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
    await settings.getByRole('button', { name: day }).click()
  }
  await expect(settings.getByRole('button', { name: 'Saturday' })).toBeDisabled()

  await settings.getByLabel(/Remind me to study/).uncheck()
  await expect.poll(() => plan(page)).toMatchObject({ reminder: null })
})

test('the app hears when there was study today', async ({ page }) => {
  await installedApp(page)
  await begin(page)
  await page.goto('/#/settings')
  await settingsOf(page)
    .getByLabel(/Remind me to study/)
    .check()
  await expect.poll(async () => (await plan(page))?.reminder).toBeTruthy()
  await page.goto('/#/library')
  await openStory(page)
  await page.getByRole('button', { name: /^(Next|Finish)/ }).click()
  const today = await page.evaluate(() => {
    const now = new Date()
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((n) => String(n).padStart(2, '0'))
      .join('-')
  })
  await expect.poll(async () => (await plan(page))?.studied).toBe(today)
})

test('news of a version that was already shown is not repeated, and a click leads to it', async ({
  page,
}) => {
  await installedApp(page)
  await begin(page)
  await page.goto('/#/settings')
  await settingsOf(page)
    .getByLabel(/Tell me about new versions/)
    .check()
  await expect.poll(() => plan(page)).toMatchObject({ updates: true, seen: '0.7.0' })
  await page.goto('/#/library')
  await page.evaluate(() => (window as unknown as Stub).click('reminder'))
  await page.evaluate(() => (window as unknown as Stub).click('update'))
  await expect(page.getByRole('region', { name: 'Updates' })).toContainText('0.7.0 is out')
})

test('a click that opened the app leads to the update', async ({ page }) => {
  await installedApp(page, { clicked: 'update' })
  await mockServices(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Español' }).click()
  await expect(page.getByRole('region', { name: 'Updates' })).toContainText('0.7.0 is out')
})

test('a phone that refuses notifications says where to allow them', async ({ page }) => {
  await installedApp(page, { allowed: false })
  await begin(page)
  await page.goto('/#/settings')
  const settings = settingsOf(page)
  await settings.getByLabel(/Remind me to study/).click()
  await expect(settings.getByRole('alert')).toContainText("doesn't let Dogear show notifications")
  await expect(settings.getByRole('button', { name: "Open the phone's settings" })).toBeVisible()
  await expect(settings.getByLabel(/Remind me to study/)).not.toBeChecked()
})

test('a browser offers no notifications', async ({ page }) => {
  await begin(page)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'About' })).toBeVisible()
  await expect(settingsOf(page)).toHaveCount(0)
})
