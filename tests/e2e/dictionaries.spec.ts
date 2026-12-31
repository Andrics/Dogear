import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, type Page, test } from '@playwright/test'
import { packDictionary, type StoredWord } from '../../src/lib/dictfile'
import { begin, openStory, storedSettings, word } from './helpers'

const packed = (lang: string, ...words: StoredWord[]) =>
  Buffer.from(
    packDictionary(
      lang,
      words.length,
      words.map((w) => [w.w, w]),
    ),
  )

const files: Record<string, Buffer> = {
  es: packed('es', { w: 'mercado', s: [['noun', 'market on this device']] }),
  ja: packed('ja', { w: '食べる', r: 'たべる', s: [['ichidan verb', 'to eat']], c: ['v1'] }),
}

const notice = (page: Page, name: string) =>
  page.getByRole('complementary', { name: `What is missing for ${name}` })

const learn = (page: Page, code: string) =>
  page.getByLabel("Language you're learning").selectOption(code)

/** Publishes the dictionaries above. Half of each file waits until `release` is called. */
class Publisher {
  held = false
  damaged = false
  private waiting: (() => void)[] = []
  private server: Server = createServer((request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*')
    const name = request.url?.split('/').pop() ?? ''
    if (name === 'catalog.json') {
      const dictionaries = Object.entries(files).map(([lang, data]) => ({
        lang,
        file: `${lang}.dogear`,
        size: data.length,
        sha256: createHash('sha256').update(data).digest('hex'),
        words: 1,
      }))
      response.end(JSON.stringify({ format: 1, dictionaries }))
      return
    }
    const data = Buffer.from(files[name.split('.')[0] as string] as Buffer)
    if (this.damaged) data[data.length - 1] = (data.at(-1) as number) ^ 255
    const half = data.length >> 1
    response.write(data.subarray(0, half))
    const rest = () => response.end(data.subarray(half))
    if (this.held) this.waiting.push(rest)
    else rest()
  })

  /** Sends what the app asks from the published address here instead. */
  async start(page: Page) {
    await new Promise<void>((done) => this.server.listen(0, '127.0.0.1', done))
    const { port } = this.server.address() as AddressInfo
    await page.addInitScript((here) => {
      const real = window.fetch
      window.fetch = (input, init) =>
        real(
          typeof input === 'string'
            ? input.replace(/^https:\/\/andrics\.github\.io\/Dogear\//, here)
            : input,
          init,
        )
    }, `http://127.0.0.1:${port}/`)
  }

  release() {
    this.held = false
    for (const rest of this.waiting.splice(0)) rest()
  }

  stop() {
    this.release()
    this.server.closeAllConnections()
    this.server.close()
  }
}

let publisher: Publisher
test.beforeEach(async ({ page }) => {
  publisher = new Publisher()
  await publisher.start(page)
})
test.afterEach(() => publisher.stop())

const settings = async (page: Page) => {
  await page.goto('/#/settings')
  return page.getByRole('region', { name: 'Dictionaries' })
}

test('downloads a dictionary, shows how far it is, and uses it offline', async ({
  page,
  context,
}) => {
  await begin(page)
  publisher.held = true
  const section = await settings(page)
  await section.getByRole('button', { name: 'Download the Spanish dictionary' }).click()

  const bar = section.getByRole('progressbar', { name: 'Downloading the Spanish dictionary' })
  await expect
    .poll(() => bar.evaluate((el: HTMLProgressElement) => el.position))
    .toBeCloseTo(0.5, 1)
  await expect(section.getByText(/^[\d.,]+ of [\d.,]+ MB|^[\d.,]+ MB of [\d.,]+ MB/)).toBeVisible()

  // The download goes on while the person does something else.
  await page.goto('/#/library')
  publisher.release()
  await expect(page.getByText('The Spanish dictionary is ready')).toBeVisible()

  await context.setOffline(true)
  await openStory(page)
  await word(page, 'mercado').click()
  await page.getByRole('button', { name: 'market on this device' }).click()
  await expect(page.getByLabel('Meaning')).toHaveValue('market on this device')
  await context.setOffline(false)

  // What it doesn't have still comes from Wiktionary, and removing it frees the space.
  await settings(page)
  await section.getByRole('button', { name: 'Remove the Spanish dictionary' }).click()
  await expect(
    section.getByRole('button', { name: 'Download the Spanish dictionary' }),
  ).toBeVisible()
  await page.goto('/#/library')
  await openStory(page)
  await word(page, 'mercado').click()
  await expect(page.getByRole('button', { name: 'market', exact: true })).toBeVisible()
})

test('a download can be cancelled and started again', async ({ page }) => {
  await begin(page)
  publisher.held = true
  const section = await settings(page)
  const start = section.getByRole('button', { name: 'Download the Spanish dictionary' })
  await start.click()
  await section.getByRole('button', { name: 'Cancel' }).click()
  await expect(section.getByRole('progressbar')).toHaveCount(0)
  publisher.release()
  await start.click()
  await expect(section.getByText(/On this device/)).toBeVisible()
})

test('a damaged download is refused', async ({ page }) => {
  await begin(page)
  publisher.damaged = true
  const section = await settings(page)
  await section.getByRole('button', { name: 'Download the Spanish dictionary' }).click()
  await expect(page.getByText("The download didn't arrive in one piece. Try again.")).toBeVisible()
  await expect(section.getByText(/On this device/)).toHaveCount(0)
})

test('gets a Japanese dictionary from the reader and shows readings', async ({ page }) => {
  await begin(page, '日本語')
  await page.goto('/#/import')
  await page.getByRole('textbox', { name: 'Title' }).fill('ご飯')
  await page.getByRole('textbox', { name: /^Text/ }).fill('私は寿司を食べました。')
  await page.getByRole('button', { name: 'Add and read' }).click()
  await word(page, '食').click()
  const panel = page.getByRole('region', { name: 'Dictionary' })
  await panel.getByRole('button', { name: /Download a Japanese dictionary/ }).click()
  await expect(panel.getByRole('heading', { name: '食べる たべる' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'to eat' })).toBeVisible()
  await expect(panel.getByRole('button', { name: /Download/ })).toHaveCount(0)
})

test.describe('what is missing for a language', () => {
  test.beforeEach(async ({ page }) => {
    // This device can only speak Spanish and Japanese.
    await page.addInitScript(() => {
      Object.defineProperty(window, 'speechSynthesis', {
        value: { getVoices: () => [{ lang: 'es-ES' }, { lang: 'ja-JP' }], cancel: () => {} },
      })
    })
    await begin(page)
  })

  test('offers the dictionary, and stops once it is here', async ({ page }) => {
    const spanish = notice(page, 'Spanish')
    await expect(spanish).toContainText('No Spanish dictionary on this device')
    await expect(spanish).not.toContainText('voice')
    await spanish.getByRole('button', { name: /^Download dictionary \(/ }).click()
    await expect(page.getByText('The Spanish dictionary is ready')).toBeVisible()
    await expect(spanish).toHaveCount(0)
  })

  test('stays away for one language only, until Settings brings it back', async ({ page }) => {
    await notice(page, 'Spanish').getByRole('button', { name: "Don't show again" }).click()
    await expect(notice(page, 'Spanish')).toHaveCount(0)
    await learn(page, 'ja')
    await expect(notice(page, 'Japanese')).toContainText('Japanese words are cut into pieces')
    await learn(page, 'es')
    await expect(page.getByRole('heading', { name: 'Spanish library' })).toBeVisible()
    await expect.poll(() => storedSettings(page)).toMatchObject({ lang: 'es' })
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Spanish library' })).toBeVisible()
    await expect(notice(page, 'Spanish')).toHaveCount(0)

    // Another problem than the one that was put away still shows.
    await page.goto('/#/settings')
    await page.getByLabel('Translate into').selectOption('fr')
    await page.goto('/#/library')
    await expect(notice(page, 'Spanish')).toContainText('Meanings are in English')
    await expect(notice(page, 'Spanish')).not.toContainText('No Spanish dictionary')

    await page.goto('/#/settings')
    await page.getByRole('button', { name: 'Show them again' }).click()
    await page.goto('/#/library')
    await expect(notice(page, 'Spanish')).toContainText('No Spanish dictionary')
  })

  test('can wait until the app starts again', async ({ page }) => {
    await notice(page, 'Spanish').getByRole('button', { name: 'Not now' }).click()
    await page.goto('/#/words')
    await page.goto('/#/library')
    await expect(page.getByRole('heading', { name: 'Spanish library' })).toBeVisible()
    await expect(notice(page, 'Spanish')).toHaveCount(0)
    await page.reload()
    await expect(notice(page, 'Spanish')).toBeVisible()
  })

  test('says when there is no dictionary at all, and no voice', async ({ page }) => {
    await learn(page, 'ko')
    const korean = notice(page, 'Korean')
    await expect(korean).toContainText('There is none to download yet')
    await expect(korean).toContainText('No Korean voice')
    await expect(korean.getByRole('button', { name: /Download/ })).toHaveCount(0)

    await page.goto('/#/import')
    await page.getByRole('textbox', { name: 'Title' }).fill('학교')
    await page.getByRole('textbox', { name: /^Text/ }).fill('학교에 갑니다.')
    await page.getByRole('button', { name: 'Add and read' }).click()
    await word(page, '학교에').click()
    await expect(page.getByText(/Korean writes small words and endings onto/)).toBeVisible()
  })
})

test.describe('the voice for zhuyin', () => {
  const start = async (page: Page, voices: string[]) => {
    await page.addInitScript((langs) => {
      Object.defineProperty(window, 'speechSynthesis', {
        value: { getVoices: () => langs.map((lang) => ({ lang })), cancel: () => {} },
      })
    }, voices)
    await begin(page)
    await learn(page, 'zh')
  }
  const options = async (page: Page) => {
    await page.goto('/#/library')
    await page.getByRole('link', { name: '折角的那一页' }).click()
    await page.getByRole('button', { name: 'Reader options' }).click()
  }
  const read = async (page: Page, readings: string) => {
    await options(page)
    await page.getByLabel('Readings above words').selectOption(readings)
  }
  const library = async (page: Page) => {
    await page.goto('/#/library')
    await expect(page.getByRole('heading', { name: 'Chinese library' })).toBeVisible()
    await expect(notice(page, 'Chinese')).toContainText('No Chinese dictionary')
  }

  test('warns when a mainland one is used instead', async ({ page }) => {
    await start(page, ['zh-CN'])
    await read(page, 'pinyin')
    await library(page)
    await expect(notice(page, 'Chinese')).not.toContainText('voice')

    await read(page, 'zhuyin')
    await expect(page.getByText('This device has no Taiwanese voice')).toBeVisible()
    await library(page)
    await expect(notice(page, 'Chinese')).toContainText('A mainland Chinese voice is used instead')
    await notice(page, 'Chinese').getByRole('button', { name: "Don't show again" }).click()
    await expect(notice(page, 'Chinese')).toHaveCount(0)
    await expect
      .poll(async () => (await storedSettings(page)).hiddenWarnings)
      .toContain('zh:taiwanese-voice')
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Chinese library' })).toBeVisible()
    await expect(notice(page, 'Chinese')).toHaveCount(0)

    // The short line stays next to the choice itself.
    await options(page)
    await expect(page.getByText('This device has no Taiwanese voice')).toBeVisible()
    await page.getByLabel('Readings above words').selectOption('pinyin')
    await expect(page.getByText('This device has no Taiwanese voice')).toHaveCount(0)
  })

  test('says nothing when there is a Taiwanese one', async ({ page }) => {
    await start(page, ['zh-CN', 'zh-TW'])
    await read(page, 'zhuyin')
    await library(page)
    await expect(notice(page, 'Chinese')).not.toContainText('voice')
  })

  test('only says that there is none when there is no Chinese voice at all', async ({ page }) => {
    await start(page, ['es-ES'])
    await read(page, 'zhuyin')
    await library(page)
    await expect(notice(page, 'Chinese')).toContainText('No Chinese voice')
    await expect(notice(page, 'Chinese')).not.toContainText('mainland')
  })
})
