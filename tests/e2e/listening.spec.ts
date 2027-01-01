import { expect, type Page, test } from '@playwright/test'
import { begin, choose, wav } from './helpers'

interface Stand {
  models?: string[]
  memory?: number
  /** What an action answers instead. */
  answers?: Record<string, object>
  /** Waits with understanding until `finish` is called. */
  slow?: boolean
  /** What is said from 1 to 2.5 seconds, and from 5 to 7. */
  said?: [string, string]
}

/** Stands in for the part of the Windows app that listens. */
async function installedApp(page: Page, stand: Stand = {}) {
  await page.addInitScript((stand) => {
    const calls: [string, object][] = []
    const { models = [], memory = 16e9, answers = {}, slow, said } = stand
    const [first, second] = said ?? ['El gato va al mercado.', 'Vuelve a casa.']
    let [samples, heard] = [0, 0]
    const actions: Record<string, (what: never, tell: (p: object) => void) => object> = {
      info: () => ({ ready: models.length > 0, models: [...models], memory }),
      download: ({ model }: { model: string }, tell) => {
        tell({ received: 100e6, total: 400e6 })
        models.push(model)
        return {}
      },
      remove: ({ model }: { model: string }) => {
        models.splice(models.indexOf(model), 1)
        return {}
      },
      start: () => {
        samples = 0
        heard = 0
        return {}
      },
      voice: ({ sound }: { sound: Int16Array | null }) => {
        const before = samples
        samples += sound?.length ?? 0
        const found = [
          [1, 2.5],
          [5, 7],
        ].filter(
          ([, end]) => (end as number) * 16000 > before && (end as number) * 16000 <= samples,
        )
        return { found: found.map((s) => s.map((n) => n * 16000)) }
      },
      hear: async () => {
        if (slow) await new Promise<void>((resolve) => Object.assign(window, { finish: resolve }))
        return { heard: { text: heard++ ? second : first } }
      },
    }
    Object.assign(window, {
      calls,
      dogearListening: {
        run: async (action: string, what: never, tell: (p: object) => void) => {
          if (action !== 'voice' && action !== 'hear') calls.push([action, what])
          return answers[action] ?? (await actions[action]?.(what, tell)) ?? {}
        },
      },
    })
  }, stand)
}
const calls = (page: Page, name: string) =>
  page.evaluate(
    (name) =>
      (window as unknown as { calls: [string, object][] }).calls
        .filter(([action]) => action === name)
        .map(([, what]) => what),
    name,
  )
const finish = (page: Page) =>
  page.evaluate(() => (window as unknown as { finish: () => void }).finish())

/** Starts making subtitles for 12 seconds of sound. */
async function addSound(page: Page, text = '') {
  await begin(page)
  await page.goto('/#/subtitles')
  await choose(page, 'Choose audio', {
    name: 'gato.wav',
    mimeType: 'audio/wav',
    buffer: wav(12),
  })
  if (text) await page.getByRole('textbox').fill(text)
  await page.getByRole('button', { name: 'Start' }).click()
}
const lines = (page: Page) => page.locator('.maker-lines .line')

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => {
    throw error
  })
})

test('writes down what is said, and can take it back', async ({ page }) => {
  await installedApp(page)
  await addSound(page)
  await expect(page.getByText('672 MB to download once', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Write down what is said' }).click()
  await expect(lines(page)).toHaveText([
    /0:01\.0.*El gato va al mercado\./s,
    /0:05\.0.*Vuelve a casa\./s,
  ])
  await expect(page.getByText(/some words will be wrong/)).toBeVisible()
  expect(await calls(page, 'download')).toEqual([{ model: 'parakeet' }])
  expect(await calls(page, 'start')).toEqual([{ model: 'parakeet', lang: 'es' }])
  expect(await calls(page, 'stop')).toHaveLength(1)

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(lines(page)).toHaveCount(0)
})

test('listens to the sound of a video', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { showOpenFilePicker: undefined }))
  await installedApp(page, { models: ['parakeet'] })
  await begin(page)
  await page.goto('/#/subtitles')
  await choose(page, 'Choose a video', 'tests/fixtures/clip.webm')
  await page.getByRole('button', { name: 'Start' }).click()
  await page.getByRole('button', { name: 'Write down what is said' }).click()
  await expect(lines(page)).toHaveText([/El gato va al mercado\./, /Vuelve a casa\./])
})

test('times a text that is there already', async ({ page }) => {
  await installedApp(page, { models: ['small'], said: ['el gato fa al mercado', 'vuelbe a casa'] })
  await addSound(page, 'El gato va al mercado.\nVuelve a casa.\nEsto nadie lo dice nunca.')
  await page.getByText('Let Dogear do it').click()
  await expect(page.getByRole('radio', { name: /smaller/ })).toBeChecked()
  await page.getByRole('button', { name: 'Time these lines' }).click()
  await expect(lines(page)).toHaveText([
    /0:01\.0.*El gato va al mercado\./s,
    /0:05\.0.*Vuelve a casa\./s,
    /Not timed.*Esto nadie lo dice nunca\./s,
  ])
  await expect(page.getByText("1 line wasn't found", { exact: false })).toBeVisible()
  expect(await calls(page, 'download')).toEqual([])
})

test('leaves a text alone that is about something else', async ({ page }) => {
  await installedApp(page, { models: ['parakeet'], said: ['Hoy llueve mucho.', 'Qué frío.'] })
  await addSound(page, 'Mi abuela cocinaba sopa de pescado cada viernes por la noche.')
  await page.getByText('Let Dogear do it').click()
  await page.getByRole('button', { name: 'Time these lines' }).click()
  await expect(page.getByRole('alert')).toContainText("doesn't seem to be what is said")
  await expect(lines(page)).toHaveText([/Not timed/])
})

test('goes on while something else is open, and keeps the result', async ({ page }) => {
  await installedApp(page, { models: ['parakeet'], slow: true })
  await addSound(page)
  await page.getByRole('button', { name: 'Write down what is said' }).click()
  await expect(page.getByText(/^Listening, 0:0/)).toBeVisible()
  await page.getByRole('link', { name: 'Back to the library' }).click()
  await finish(page)
  await page.waitForTimeout(100)
  await finish(page)
  await expect(page.getByText('The subtitles of “gato” are ready')).toBeVisible()
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(lines(page)).toHaveCount(2)
})

test('stops when asked to', async ({ page }) => {
  await installedApp(page, { models: ['parakeet'], slow: true })
  await addSound(page)
  await page.getByRole('button', { name: 'Write down what is said' }).click()
  await expect(page.getByText(/^Listening, 0:0/)).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await finish(page)
  await expect(page.getByRole('button', { name: 'Write down what is said' })).toBeVisible()
  await expect(lines(page)).toHaveCount(0)
})

test('says what went wrong, and suggests less for a small device', async ({ page }) => {
  await installedApp(page, { memory: 3.6e9, answers: { start: { problem: 'memory' } } })
  await addSound(page)
  await expect(page.getByRole('radio', { name: /smaller/ })).toBeChecked()
  await expect(page.getByRole('radio', { name: /too much for the memory/ })).not.toBeChecked()
  await page.getByRole('button', { name: 'Write down what is said' }).click()
  await expect(page.getByRole('alert')).toContainText('ran out of memory')
})

test('tells after a restart that listening was cut off', async ({ page }) => {
  await installedApp(page, { models: ['parakeet'], slow: true })
  await addSound(page)
  await page.getByRole('button', { name: 'Write down what is said' }).click()
  await expect(page.getByText(/^Listening, 0:0/)).toBeVisible()
  await page.reload()
  await expect(page.getByText(/Dogear was closed while it was listening/)).toBeVisible()
  await expect(page.getByRole('radio', { name: /smaller/ })).toBeChecked()
})

test('gives the space back', async ({ page }) => {
  await installedApp(page, { models: ['parakeet', 'small'] })
  await begin(page)
  await page.goto('/#/settings')
  const kept = page.getByRole('region', { name: 'Automatic subtitles' })
  await kept.getByRole('button', { name: 'Remove Parakeet' }).click()
  await expect(page.getByText('That freed 672 MB')).toBeVisible()
  await expect(kept.getByRole('listitem')).toHaveCount(1)
  await kept.getByRole('button', { name: 'Remove Whisper Small' }).click()
  await expect(kept).toHaveCount(0)
})

test('is not offered in a browser', async ({ page }) => {
  await addSound(page)
  await expect(page.getByRole('heading', { name: 'Subtitles', exact: true })).toBeVisible()
  await expect(page.getByText('Let Dogear do it')).toHaveCount(0)
})
