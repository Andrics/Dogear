import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { begin, wav } from './helpers'

const format = (id: string, change: object) => ({
  id,
  video: false,
  audio: false,
  type: 'webm',
  codec: 'vp9',
  height: 0,
  fps: 0,
  hdr: false,
  rate: 100,
  size: 10e6,
  rank: 10,
  ...change,
})
const FORMATS = [
  format('v1080', { video: true, height: 1080, fps: 25, size: 90e6 }),
  format('v360', { video: true, height: 360, fps: 25, size: 20e6 }),
  format('a130', { audio: true, codec: 'opus', rate: 130, size: 4e6 }),
  format('a50', { audio: true, codec: 'opus', rate: 50, size: 1e6 }),
]
const MANUAL = { id: 'es-419', lang: 'es-419', auto: false }
const AUTO = { id: 'es-orig', lang: 'es', auto: true }
const LINK = 'https://youtu.be/abcdefghijk?si=x'

interface Stand {
  captions?: object[]
  formats?: object[]
  /** What an action answers instead. */
  answers?: Record<string, object>
  /** Leaves the download running until `finish` is called. */
  slow?: boolean
  /** For how many seconds YouTube holds the download back. */
  waiting?: number
}

/** Stands in for the part of the Windows app that talks to YouTube. */
async function installedApp(page: Page, stand: Stand = {}) {
  const media = readFileSync('tests/fixtures/clip.webm')
  await page.route('**/videos/clip.webm', (route) =>
    route.fulfill({ body: media, contentType: 'video/webm' }),
  )
  await page.route('**/youtube/abcdefghijk/whole.webm', (route) =>
    route.fulfill({ body: wav(12), contentType: 'audio/wav' }),
  )
  await page.addInitScript(
    ({ stand, formats }) => {
      const calls: [string, object][] = []
      let finish = () => {}
      let cancelled = false
      Object.assign(window, {
        calls,
        finish: () => finish(),
        dogearYouTube: {
          has: async () => false,
          cancel: async () => {
            cancelled = true
            finish()
          },
          async run(action: string, what: { formats?: string[] }, onProgress: (p: object) => void) {
            calls.push([action, what])
            const answer = stand.answers?.[action]
            if (answer) return answer
            if (action === 'look') {
              return {
                video: {
                  id: 'abcdefghijk',
                  title: 'Un gato en la ventana',
                  author: 'Gatos Libres',
                  duration: 75,
                  lang: 'es',
                  license: '',
                  live: false,
                  formats: stand.formats ?? formats,
                  captions: stand.captions ?? [],
                },
              }
            }
            if (action === 'captions') {
              return {
                captions: JSON.stringify({
                  events: [
                    { tStartMs: 500, dDurationMs: 4000, segs: [{ utf8: 'Hola, gato.' }] },
                    { tStartMs: 5000, dDurationMs: 6000, segs: [{ utf8: '¿Qué\nmiras?' }] },
                  ],
                }),
              }
            }
            if (action === 'download') {
              onProgress({ received: 30e6, total: 94e6, waiting: stand.waiting })
              if (stand.slow) {
                await new Promise<void>((resolve) => {
                  finish = resolve
                })
              }
              if (cancelled) return { problem: 'cancelled' }
              return what.formats?.[0]?.startsWith('v')
                ? { uri: 'videos/clip.webm', name: 'Un gato.webm' }
                : { uri: 'youtube/abcdefghijk/whole.webm', name: 'Un gato.webm' }
            }
            return {}
          },
        },
      })
    },
    { stand, formats: FORMATS },
  )
}

const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as { calls: [string, object][] }).calls)
const asked = async (page: Page) =>
  (await calls(page)).map(([name]) => name).filter((name) => name !== 'has')

async function agree(page: Page) {
  await begin(page)
  await page.getByRole('link', { name: 'Add something' }).first().click()
  await page.getByRole('link', { name: 'Download from YouTube' }).click()
  await expect(page.getByLabel('Link to the video')).toBeHidden()
  const next = page.getByRole('button', { name: 'Continue' })
  await expect(next).toBeDisabled()
  await page.getByLabel(/only download what I'm allowed to/).check()
  await next.click()
}

async function find(page: Page) {
  await page.getByLabel('Link to the video').fill(LINK)
  await page.getByRole('button', { name: 'Find the video' }).click()
}

test('is not offered in a browser, which cannot do it', async ({ page }) => {
  await begin(page)
  await page.goto('/#/import')
  await expect(page.getByRole('link', { name: 'Make subtitles' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Download from YouTube' })).toHaveCount(0)
  await page.goto('/#/youtube')
  await expect(page.getByText('only works in the Windows and Android apps')).toBeVisible()
})

test('downloads the best video with subtitles that a person made', async ({ page }) => {
  await installedApp(page, { captions: [AUTO, MANUAL] })
  await agree(page)
  await page.getByLabel('Link to the video').fill('https://example.com/watch?v=abcdefghijk')
  await page.getByRole('button', { name: 'Find the video' }).click()
  await expect(page.getByText("isn't a link to a YouTube video")).toBeVisible()
  expect(await asked(page)).toEqual([])

  await find(page)
  await expect(page.getByText('Gatos Libres · 1:15')).toBeVisible()
  await expect(page.getByLabel('Video quality')).toContainText('Best: 1080p, 94 MB')
  await expect(page.getByRole('combobox', { name: /^Subtitles/ })).toHaveValue('es-419')
  await page.getByRole('button', { name: 'Download (94 MB)' }).click()
  await expect(page).toHaveURL(/#\/watch\//)
  await expect(page.getByText('¿Qué miras?').first()).toBeVisible()
  expect((await calls(page)).slice(-2)).toEqual([
    ['captions', { id: 'abcdefghijk', track: 'es-419', auto: false }],
    ['download', { id: 'abcdefghijk', formats: ['v1080', 'a130'] }],
  ])

  // It is still found after a restart, and the disclaimer isn't shown twice.
  await page.goto('/#/library')
  await page.reload()
  await page.getByRole('link', { name: 'Un gato en la ventana', exact: true }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.waitForFunction(() => (document.querySelector('video')?.currentTime ?? 0) > 0.5)
  await page.goto('/#/youtube')
  await expect(page.getByLabel('Link to the video')).toBeVisible()
})

test('warns about automatic subtitles before using them', async ({ page }) => {
  await installedApp(page, { captions: [AUTO] })
  await agree(page)
  await find(page)
  await expect(page.getByText('Nobody made Spanish subtitles')).toBeVisible()
  await page.getByRole('button', { name: /^Download \(/ }).click()
  await expect(page.getByText('These subtitles were made automatically')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  expect(await asked(page)).toEqual(['prepare', 'look'])
  await page.getByRole('button', { name: /^Download \(/ }).click()
  await page.getByRole('button', { name: 'Use them' }).click()
  await expect(page).toHaveURL(/#\/watch\//)
  await expect(page.getByText('Hola, gato.').first()).toBeVisible()
})

test('goes on without automatic subtitles when they are refused', async ({ page }) => {
  await installedApp(page, { captions: [AUTO] })
  await agree(page)
  await find(page)
  await page.getByRole('button', { name: /^Download \(/ }).click()
  await page.getByRole('button', { name: 'Download without subtitles' }).click()
  await expect(page).toHaveURL(/#\/watch\//)
  expect(await asked(page)).toEqual(['prepare', 'look', 'download'])
})

test('downloads only the sound, in the quality that was picked', async ({ page }) => {
  await installedApp(page, { captions: [MANUAL] })
  await agree(page)
  await find(page)
  await page.getByLabel('Only the sound').check()
  await expect(page.getByLabel('Video quality')).toHaveCount(0)
  await page.getByLabel('Sound quality').selectOption({ label: '50 kbps, 1 MB' })
  await page.getByRole('button', { name: 'Download (1 MB)' }).click()
  await expect(page).toHaveURL(/#\/read\//)
  await expect(page.locator('.text')).toContainText('Hola, gato.')
  expect(await calls(page)).toContainEqual(['download', { id: 'abcdefghijk', formats: ['a50'] }])
  expect((await asked(page)).at(-1)).toBe('clear')
  await page.goto('/#/library')
  await expect(page.locator('.lesson').filter({ hasText: 'Un gato' })).toContainText('with audio')
})

test('says that YouTube makes people wait', async ({ page }) => {
  await installedApp(page, { slow: true, waiting: 12 })
  await agree(page)
  await find(page)
  await page.getByRole('button', { name: /^Download \(/ }).click()
  await expect(page.getByText('Starts in 12 seconds.')).toBeVisible()
  await expect(page.getByText('30 MB of')).toHaveCount(0)
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText('Starts in 12 seconds.')).toHaveCount(0)
})

test('explains a block by YouTube, and leaves YouTube alone until it is over', async ({ page }) => {
  await installedApp(page, { captions: [MANUAL], answers: { download: { problem: 'blocked' } } })
  await agree(page)
  await find(page)
  await page.getByRole('button', { name: /^Download \(/ }).click()
  await expect(page.getByText('YouTube has blocked downloads for a while')).toBeVisible()
  await expect(page.getByText(/You can try again at/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Download \(/ })).toBeDisabled()
  // Starting again doesn't get around it.
  await page.reload()
  await page.getByLabel('Link to the video').fill(LINK)
  await expect(page.getByRole('button', { name: 'Find the video' })).toBeDisabled()
  expect(await asked(page)).toEqual([])
  // An hour later it does work.
  await page.clock.setFixedTime(Date.now() + 61 * 60_000)
  await page.reload()
  await find(page)
  await expect(page.getByText('Gatos Libres')).toBeVisible()
})

test('says what is wrong with a video, and can be cancelled', async ({ page }) => {
  await installedApp(page, { slow: true })
  await agree(page)
  await find(page)
  await expect(page.getByText('This video has no Spanish subtitles')).toBeVisible()
  await page.getByRole('button', { name: /^Download \(/ }).click()
  await expect(page.getByText('30 MB of 94 MB')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: /^Download \(/ })).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('goes on while the person is on another page', async ({ page }) => {
  await installedApp(page, { slow: true })
  await agree(page)
  await find(page)
  await page.getByRole('button', { name: /^Download \(/ }).click()
  await expect(page.getByText('30 MB of 94 MB')).toBeVisible()
  await page.getByRole('link', { name: 'Library', exact: true }).click()
  await page.evaluate(() => (window as unknown as { finish: () => void }).finish())
  await expect(page.getByText('Un gato en la ventana is in your library')).toBeVisible()
  await expect(page).toHaveURL(/#\/library/)
})

test('shows a problem in plain words, with the details folded away', async ({ page }) => {
  const look = { problem: 'age', detail: 'ERROR: [youtube] Sign in to confirm your age' }
  await installedApp(page, { answers: { look } })
  await agree(page)
  await find(page)
  await expect(page.getByText('only shows this video to people who are signed in')).toBeVisible()
  await expect(page.getByText('ERROR: [youtube]')).toBeHidden()
  await expect(page.getByText('YouTube has blocked downloads')).toHaveCount(0)
})
