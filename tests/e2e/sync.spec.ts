import { type Browser, expect, type Page, test } from '@playwright/test'
import { begin, openStory, word } from './helpers'

/** A small Dropbox that two devices share. */
class FakeDropbox {
  files = new Map<string, { data: Buffer; rev: string }>()
  connected = true
  private revs = 0

  async attach(page: Page) {
    await page.route(/dropboxapi\.com/, async (route) => {
      const request = route.request()
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*, authorization',
        'access-control-expose-headers': 'dropbox-api-result',
      }
      const reply = (json: unknown, status = 200) => route.fulfill({ status, json, headers: cors })
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors })

      const endpoint = new URL(request.url()).pathname
      if (endpoint === '/oauth2/token') {
        const form = new URLSearchParams(request.postData() ?? '')
        const valid = form.get('code') === 'good-code' || form.has('refresh_token')
        if (!valid || !this.connected) return reply({ error: 'invalid_grant' }, 400)
        return reply({ access_token: 'a', refresh_token: 'r', expires_in: 14400 })
      }
      const args = JSON.parse(request.headers()['dropbox-api-arg'] ?? request.postData() ?? 'null')
      const file = this.files.get(args?.path)
      if (endpoint === '/2/files/upload') {
        const wanted = args.mode.update ?? (args.mode === 'add' ? undefined : file?.rev)
        if (wanted !== file?.rev) return reply({ error_summary: 'path/conflict/file/.' }, 409)
        const rev = `rev${++this.revs}`
        this.files.set(args.path, { data: request.postDataBuffer() ?? Buffer.alloc(0), rev })
        return reply({ rev })
      }
      if (endpoint === '/2/files/list_folder') return reply({ entries: [], has_more: false })
      if (endpoint === '/2/auth/token/revoke') return reply(null)
      if (!file) return reply({ error_summary: 'path/not_found/..' }, 409)
      if (endpoint === '/2/files/get_metadata') return reply({ rev: file.rev })
      return route.fulfill({
        body: file.data,
        headers: { ...cors, 'dropbox-api-result': JSON.stringify({ rev: file.rev }) },
      })
    })
  }
}

async function device(browser: Browser, dropbox: FakeDropbox) {
  const page = await (await browser.newContext()).newPage()
  await dropbox.attach(page)
  await begin(page)
  return page
}

async function connect(page: Page) {
  await page.goto('/#/settings')
  await expect(page.getByRole('link', { name: 'Get a code from Dropbox' })).toHaveAttribute(
    'href',
    /^https:\/\/www\.dropbox\.com\/oauth2\/authorize\?client_id=test-key&.*code_challenge=/,
  )
  await page.getByLabel('Code from Dropbox').fill('good-code')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(page.getByText(/Last synced/)).toBeVisible()
}

async function syncNow(page: Page) {
  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Sync now' }).click()
  await expect(page.getByRole('button', { name: 'Sync now' })).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
}

async function save(page: Page, text: string, meaning: string) {
  await page.goto('/#/library')
  await openStory(page)
  await word(page, text).click()
  await page.getByLabel('Meaning').fill(meaning)
  await page.getByLabel('Meaning').press('Enter')
  await expect(word(page, text)).toHaveClass(/s1/)
}

test('keeps two devices in step in both directions', async ({ browser }) => {
  const dropbox = new FakeDropbox()
  const pc = await device(browser, dropbox)
  const phone = await device(browser, dropbox)
  await save(pc, 'libro', 'book')
  await save(phone, 'mesa', 'table')

  await connect(pc)
  await connect(phone)
  await syncNow(pc)

  for (const page of [pc, phone]) {
    await page.goto('/#/words')
    await expect(page.getByLabel('Meaning of libro')).toHaveValue('book')
    await expect(page.getByLabel('Meaning of mesa')).toHaveValue('table')
    await page.context().close()
  }
})

test('sends changes when the app is left and picks them up when it is opened', async ({
  browser,
}) => {
  const dropbox = new FakeDropbox()
  const pc = await device(browser, dropbox)
  const phone = await device(browser, dropbox)
  await connect(pc)
  await connect(phone)

  await save(pc, 'libro', 'book')
  const before = dropbox.files.get('/state.json.gz')?.rev
  await pc.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => dropbox.files.get('/state.json.gz')?.rev).not.toBe(before)

  await phone.goto('/#/words')
  await phone.reload()
  await expect(phone.getByLabel('Meaning of libro')).toHaveValue('book')
  await pc.context().close()
  await phone.context().close()
})

test('explains a wrong code and an ended connection, and loses nothing', async ({ browser }) => {
  const dropbox = new FakeDropbox()
  const page = await device(browser, dropbox)
  await page.goto('/#/settings')
  await page.getByLabel('Code from Dropbox').fill('bad-code')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(page.getByText(/didn't accept that code/)).toBeVisible()

  await connect(page)
  await save(page, 'libro', 'book')
  dropbox.connected = false
  await page.goto('/#/settings')
  await page.reload()
  await expect(page.getByRole('alert')).toHaveText(/Connect it again/)
  await expect(page.getByLabel('Code from Dropbox')).toBeVisible()
  await page.goto('/#/words')
  await expect(page.getByLabel('Meaning of libro')).toHaveValue('book')
  await page.context().close()
})
