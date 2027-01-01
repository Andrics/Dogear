import { readFileSync } from 'node:fs'
import { type Browser, expect, type Page, test } from '@playwright/test'
import {
  addPicture,
  audioMode,
  begin,
  choose,
  openStory,
  putVideo,
  STORY,
  savedWord,
  wav,
  word,
} from './helpers'

/** A small Dropbox that two devices share. */
class FakeDropbox {
  files = new Map<string, { data: Buffer; rev: string }>()
  connected = true
  /** Bytes left, for the videos. */
  room = 2e9
  private uploads = new Map<string, Buffer>()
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
      if (endpoint === '/2/files/upload_session/start') {
        const session_id = `upload${++this.revs}`
        this.uploads.set(session_id, Buffer.alloc(0))
        return reply({ session_id })
      }
      if (args?.cursor?.session_id) {
        const { session_id, offset } = args.cursor
        const held = this.uploads.get(session_id) ?? Buffer.alloc(0)
        if (held.length !== offset) {
          const error = { '.tag': 'incorrect_offset', correct_offset: held.length }
          return reply({ error, error_summary: 'incorrect_offset/' }, 409)
        }
        if (endpoint.endsWith('append_v2')) {
          this.uploads.set(
            session_id,
            Buffer.concat([held, request.postDataBuffer() ?? Buffer.alloc(0)]),
          )
          return reply(null)
        }
        const rev = `rev${++this.revs}`
        this.files.set(args.commit.path, { data: held, rev })
        return reply({ rev })
      }
      if (endpoint === '/2/users/get_space_usage') {
        return reply({ used: 0, allocation: { '.tag': 'individual', allocated: this.room } })
      }
      if (endpoint === '/2/files/delete_batch') {
        for (const { path } of args.entries) {
          for (const key of this.files.keys()) {
            if (`${key}/`.toLowerCase().startsWith(`${path}/`)) this.files.delete(key)
          }
        }
        return reply({ '.tag': 'complete' })
      }
      const wantedRev = /^rev:(.*)/.exec(args?.path ?? '')?.[1]
      const file = wantedRev
        ? [...this.files.values()].find((f) => f.rev === wantedRev)
        : this.files.get(args?.path)
      if (endpoint === '/2/files/upload') {
        const wanted = args.mode.update ?? (args.mode === 'add' ? undefined : file?.rev)
        if (wanted !== file?.rev) return reply({ error_summary: 'path/conflict/file/.' }, 409)
        const rev = `rev${++this.revs}`
        this.files.set(args.path, { data: request.postDataBuffer() ?? Buffer.alloc(0), rev })
        return reply({ rev })
      }
      if (endpoint === '/2/files/list_folder') {
        const entries = [...this.files]
          .filter(([path]) => path.startsWith(`${args.path}/`))
          .map(([path, { data, rev }]) => ({
            '.tag': 'file',
            name: path.split('/').pop(),
            path_lower: path.toLowerCase(),
            size: data.length,
            rev,
            server_modified: new Date().toISOString(),
          }))
        return reply({ entries, has_more: false })
      }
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
  // The button only turns off a moment after the click, so it can't tell when the sync is done.
  // Syncs take turns with this lock, so getting it means that the one just asked for is over.
  await page.evaluate(() => navigator.locks.request('dogear-sync', () => {}))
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
  // The tap alone gives it that colour. Leaving at once would cut off storing the meaning.
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          new Promise((resolve) => {
            const opening = indexedDB.open('dogear')
            opening.onsuccess = () => {
              const db = opening.result
              const asked = db.transaction('terms').objectStore('terms').get(id)
              asked.onsuccess = () => {
                db.close()
                resolve(asked.result?.meaning)
              }
            }
          }),
        `es|${text}`,
      ),
    )
    .toBe(meaning)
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
    await expect(savedWord(page, 'libro')).toContainText('book')
    await expect(savedWord(page, 'mesa')).toContainText('table')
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
  await expect(savedWord(phone, 'libro')).toContainText('book')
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
  await expect(savedWord(page, 'libro')).toContainText('book')
  await page.context().close()
})

const clip = readFileSync('tests/fixtures/clip.webm')
const videos = (dropbox: FakeDropbox) =>
  [...dropbox.files.keys()].filter((path) => path.startsWith('/videos/'))

/** Two connected devices, the first with a video in its library. */
async function withVideo(browser: Browser, dropbox: FakeDropbox) {
  const pc = await (await browser.newContext()).newPage()
  await dropbox.attach(pc)
  await putVideo(pc, 'serie.webm', clip)
  await begin(pc)
  await connect(pc)
  await pc.goto('/#/import')
  await pc.getByLabel(/^Text/).fill('El gato va al mercado.')
  await pc.getByLabel(/^Title/).fill('Serie')
  await pc.getByRole('button', { name: 'Choose a video' }).click()
  await pc.getByRole('button', { name: 'Add and watch' }).click()
  await expect(pc.getByLabel('Video', { exact: true })).toBeVisible()
  const phone = await device(browser, dropbox)
  await connect(phone)
  return { pc, phone }
}

const everyVideo = (page: Page) => page.getByLabel(/Sync videos on this device/)
const thisVideo = (page: Page) => page.getByLabel(/^Sync this video/)
async function options(page: Page) {
  await page.goto('/#/library')
  await page.getByLabel('Options for Serie').click()
}

test('brings videos along once both devices turn that on', async ({ browser }, info) => {
  const dropbox = new FakeDropbox()
  const { pc, phone } = await withVideo(browser, dropbox)
  await syncNow(pc)
  await expect(everyVideo(pc)).not.toBeChecked()
  await expect(pc.getByText(/you can still choose for a single lesson/)).toBeVisible()
  expect(videos(dropbox)).toEqual([])

  await everyVideo(pc).check()
  await expect.poll(() => videos(dropbox)).toEqual([expect.stringMatching(/\/serie\.webm$/)])
  await pc.screenshot({ path: info.outputPath('settings.png'), fullPage: true })

  await syncNow(phone)
  await phone.goto('/#/library')
  await expect(phone.getByText('video in your Dropbox')).toBeVisible()
  await options(phone)
  await phone.getByRole('button', { name: /(Make|Edit) subtitles/ }).click()
  await expect(phone.getByRole('button', { name: /^Get it/ })).toBeVisible()
  await phone.goto('/#/settings')
  await everyVideo(phone).check()
  await phone.goto('/#/library')
  await expect(phone.getByText('with video')).toBeVisible()
  // The copy is still there after a restart.
  await phone.reload()
  await phone.getByRole('link', { name: 'Serie', exact: true }).click()
  await phone.getByRole('button', { name: 'Play', exact: true }).click()
  await expect
    .poll(() => phone.locator('video').evaluate((el: HTMLVideoElement) => el.currentTime))
    .toBeGreaterThan(0.5)
  await pc.context().close()
  await phone.context().close()
})

test('syncs a single video, whatever the setting for all of them says', async ({
  browser,
}, info) => {
  const dropbox = new FakeDropbox()
  const { pc, phone } = await withVideo(browser, dropbox)
  await options(pc)
  await expect(thisVideo(pc)).not.toBeChecked()
  await expect(pc.getByText(/^Off, because syncing all videos is off/)).toBeVisible()
  await thisVideo(pc).check()
  await expect(pc.getByText(/ignores the setting for all videos/)).toBeVisible()
  await pc.screenshot({ path: info.outputPath('lesson.png') })
  await expect.poll(() => videos(dropbox)).toHaveLength(1)

  // The choice travels with the lesson, so the other device follows it too.
  await syncNow(phone)
  await phone.goto('/#/library')
  await expect(phone.getByText('with video')).toBeVisible()

  await phone.goto('/#/settings')
  await everyVideo(phone).check()
  await options(phone)
  await thisVideo(phone).uncheck()
  await expect(phone.getByText(/never syncs/)).toBeVisible()
  await expect.poll(() => videos(dropbox)).toHaveLength(0)
  await expect(phone.getByText('with video')).toBeVisible()
  await syncNow(phone)
  expect(videos(dropbox)).toEqual([])
  await phone.goto('/#/library')
  await expect(phone.getByText('with video')).toBeVisible()
  await pc.context().close()
  await phone.context().close()
})

test('says when Dropbox has no room for a video, and keeps syncing words', async ({ browser }) => {
  const dropbox = new FakeDropbox()
  dropbox.room = 1000
  const { pc, phone } = await withVideo(browser, dropbox)
  await pc.goto('/#/settings')
  await everyVideo(pc).check()
  await expect(pc.getByText(/Your Dropbox has .* left, and serie\.webm needs/)).toBeVisible()
  await expect(pc.getByText(/Last synced/)).toBeVisible()

  dropbox.room = 2e9
  await syncNow(pc)
  await expect.poll(() => videos(dropbox)).toHaveLength(1)
  await expect(pc.getByText(/Your Dropbox has/)).toHaveCount(0)
  await pc.context().close()
  await phone.context().close()
})

const sounds = (dropbox: FakeDropbox) =>
  [...dropbox.files.keys()].filter((path) => path.startsWith('/audio/'))
const everyAudio = (page: Page) => page.getByLabel(/Sync audio on this device/)
const thisAudio = (page: Page) => page.getByLabel(/^Sync this audio/)

/** Two connected devices, the first with audio in its library. */
async function withAudio(browser: Browser, dropbox: FakeDropbox) {
  const phone = await device(browser, dropbox)
  await connect(phone)
  await phone.goto('/#/import')
  await phone.getByLabel(/^Text/).fill('El gato duerme.')
  await phone.getByLabel(/^Title/).fill('Serie')
  await choose(phone, 'Choose audio', { name: 'a.wav', mimeType: 'audio/wav', buffer: wav(4) })
  await phone.getByRole('button', { name: 'Add and read' }).click()
  await expect(phone.locator('.text')).toContainText('El gato')
  const pc = await device(browser, dropbox)
  await connect(pc)
  return { pc, phone }
}

test('brings audio along once both devices turn that on', async ({ browser }, info) => {
  const dropbox = new FakeDropbox()
  const { pc, phone } = await withAudio(browser, dropbox)
  await syncNow(phone)
  await expect(everyAudio(phone)).not.toBeChecked()
  expect(sounds(dropbox)).toEqual([])
  await everyAudio(phone).check()
  await expect.poll(() => sounds(dropbox)).toEqual([expect.stringMatching(/\/a\.wav$/)])

  await syncNow(pc)
  await pc.screenshot({ path: info.outputPath('settings.png'), fullPage: true })
  await pc.goto('/#/library')
  await expect(pc.getByText('audio in your Dropbox')).toBeVisible()
  await pc.goto('/#/settings')
  await everyAudio(pc).check()
  await pc.goto('/#/library')
  await expect(pc.getByText('with audio')).toBeVisible()
  // It's still there after a restart, and plays to the end.
  await pc.reload()
  await pc.getByRole('link', { name: 'Serie', exact: true }).click()
  await audioMode(pc)
  await pc.getByRole('button', { name: 'Play', exact: true }).click()
  await expect
    .poll(() => pc.locator('audio').evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0.5)
  expect(await pc.locator('audio').evaluate((el: HTMLAudioElement) => el.duration)).toBeCloseTo(4)
  await pc.context().close()
  await phone.context().close()
})

test('gets the audio of a single lesson from where it is read', async ({ browser }, info) => {
  const dropbox = new FakeDropbox()
  const { pc, phone } = await withAudio(browser, dropbox)
  await options(phone)
  await expect(phone.getByText(/^Off, because syncing all audio is off/)).toBeVisible()
  await thisAudio(phone).check()
  await expect.poll(() => sounds(dropbox)).toHaveLength(1)
  await phone.screenshot({ path: info.outputPath('lesson.png') })
  // Takes the choice back for the other device, so that it has to ask.
  await phone.getByRole('button', { name: 'Use the setting for all audio' }).click()
  await expect(phone.getByText(/^Off, because syncing all audio is off/)).toBeVisible()
  await syncNow(phone)

  await syncNow(pc)
  await pc.goto('/#/library')
  await expect(pc.getByText('audio in your Dropbox')).toBeVisible()
  await pc.getByRole('link', { name: 'Serie', exact: true }).click()
  await expect(pc.getByText("This lesson's audio is in your Dropbox.")).toBeVisible()
  await pc.screenshot({ path: info.outputPath('reader.png') })
  await pc.getByRole('button', { name: /^Get it/ }).click()
  await expect(pc.getByText("This lesson's audio is in your Dropbox.")).toHaveCount(0)
  await audioMode(pc)

  await options(pc)
  await thisAudio(pc).uncheck()
  await expect.poll(() => sounds(dropbox)).toHaveLength(0)
  await syncNow(phone)
  await phone.goto('/#/library')
  await expect(phone.getByText('with audio')).toBeVisible()
  await pc.context().close()
  await phone.context().close()
})

test('keeps both texts when two devices replaced the same one, and says which audio is old', async ({
  browser,
}, info) => {
  const dropbox = new FakeDropbox()
  const pc = await device(browser, dropbox)
  await pc.goto('/#/import')
  await pc.getByLabel(/^Text/).fill('El gato duerme.')
  await pc.getByLabel(/^Title/).fill('Cuento')
  await choose(pc, 'Choose audio', { name: 'a.wav', mimeType: 'audio/wav', buffer: wav(2) })
  await pc.getByRole('button', { name: 'Add and read' }).click()
  await expect(pc.locator('.text')).toContainText('El gato')
  await connect(pc)
  const phone = await device(browser, dropbox)
  await connect(phone)

  for (const [page, text] of [
    [pc, 'La lluvia cae.'],
    [phone, 'El sol sale.'],
  ] as const) {
    await page.goto('/#/library')
    await page.getByLabel('Options for Cuento').click()
    await page.getByRole('button', { name: 'Edit or replace text' }).click()
    await page.getByRole('textbox', { name: /^Text/ }).fill(text)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Lesson changed')).toBeVisible()
  }
  await syncNow(pc)
  await syncNow(phone)
  await syncNow(pc)

  for (const page of [pc, phone]) {
    await page.goto('/#/library')
    await page.getByRole('link', { name: 'Cuento (other version)' }).click()
    await expect(page.locator('.text')).toContainText('La lluvia cae.')
    await page.goto('/#/library')
    await page.getByRole('link', { name: 'Cuento', exact: true }).click()
    await expect(page.locator('.text')).toContainText('El sol sale.')
  }
  const note = pc.getByText(/The audio here was added for the old one/)
  await expect(note).toBeVisible()
  await pc.screenshot({ path: info.outputPath('outdated.png') })
  await pc.getByRole('button', { name: 'It still fits' }).click()
  await expect(note).toHaveCount(0)
  await pc.context().close()
  await phone.context().close()
})

test('brings lesson pictures along, and a removed one stays away', async ({ browser }) => {
  const dropbox = new FakeDropbox()
  const pc = await device(browser, dropbox)
  const phone = await device(browser, dropbox)
  await connect(pc)
  await connect(phone)
  const own = (page: Page) => page.locator('.lesson', { hasText: STORY }).locator('.thumb img')
  await pc.goto('/#/library')
  await addPicture(pc)
  await expect(own(pc)).toBeVisible()
  await syncNow(pc)
  // Reading elsewhere in the meantime doesn't get in the way.
  await save(phone, 'mesa', 'table')
  await syncNow(phone)
  await phone.goto('/#/library')
  await expect(own(phone)).toBeVisible()
  await expect.poll(() => own(phone).evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1280)

  // Another text in the lesson leaves the picture where it is, on both devices.
  await phone.getByLabel(`Options for ${STORY}`).click()
  await phone.getByRole('button', { name: 'Edit or replace text' }).click()
  await phone.getByRole('textbox', { name: /^Text/ }).fill('La lluvia cae.')
  await phone.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(phone.getByText('Lesson changed')).toBeVisible()
  await expect(own(phone)).toBeVisible()
  await syncNow(phone)
  await syncNow(pc)
  await pc.goto('/#/library')
  await expect(own(pc)).toBeVisible()
  await pc.getByRole('link', { name: STORY }).click()
  await expect(pc.locator('.text')).toContainText('La lluvia cae.')
  await phone.goto('/#/library')

  await phone.getByLabel(`Options for ${STORY}`).click()
  await phone.getByRole('button', { name: 'Change picture' }).click()
  await phone.getByRole('button', { name: 'Remove picture' }).click()
  await expect(phone.getByText('Picture removed')).toBeVisible()
  await syncNow(phone)
  await syncNow(pc)
  await syncNow(phone)
  for (const page of [pc, phone]) {
    await page.goto('/#/library')
    await expect(page.getByRole('link', { name: STORY })).toBeVisible()
    await expect(own(page)).toHaveCount(0)
  }
  await pc.goto('/#/words')
  await expect(savedWord(pc, 'mesa')).toContainText('table')
  await pc.context().close()
  await phone.context().close()
})

test('keeps syncing words when the synced pictures are damaged', async ({ browser }) => {
  const dropbox = new FakeDropbox()
  dropbox.files.set('/pictures.json.gz', { data: Buffer.from('no'), rev: 'bad' })
  const pc = await device(browser, dropbox)
  await save(pc, 'libro', 'book')
  await connect(pc)
  await expect(pc.getByRole('alert')).toHaveText(/pictures are damaged/)
  const phone = await device(browser, dropbox)
  await connect(phone)
  await phone.goto('/#/words')
  await expect(savedWord(phone, 'libro')).toContainText('book')
  await pc.context().close()
  await phone.context().close()
})

test('brings corrected words along, and what was taken back stays away', async ({ browser }) => {
  const dropbox = new FakeDropbox()
  const pc = await device(browser, dropbox)
  const phone = await device(browser, dropbox)
  await save(pc, 'libro', 'book')
  const panel = pc.getByRole('complementary', { name: 'Selected word' })
  await panel.getByRole('button', { name: 'Join or split' }).click()
  await panel.getByRole('button', { name: 'Split between b and r' }).click()
  await panel.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(word(pc, 'lib')).toBeVisible()
  await connect(pc)
  await connect(phone)
  await phone.goto('/#/library')
  await openStory(phone)
  await expect(word(phone, 'lib')).toBeVisible()
  await expect(phone.locator('.phrase', { hasText: 'libro' }).first()).toHaveClass(/learning/)

  await phone.goto('/#/settings')
  await phone.getByRole('button', { name: 'Take back lib | ro' }).click()
  await syncNow(phone)
  await syncNow(pc)
  await expect(pc.getByRole('region', { name: 'Corrected words' })).toHaveCount(0)
  await pc.goto('/#/library')
  await openStory(pc)
  await expect(word(pc, 'libro')).toHaveClass(/s1/)
  await pc.context().close()
  await phone.context().close()
})
