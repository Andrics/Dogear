// Makes subtitles with the real engine and real models, in an installed app. Never part of the
// automatic tests, because each model is hundreds of megabytes. It takes a recording of someone who
// reads this, which comes with the models from Hugging Face:
//
//   https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main/test_wavs/0.wav
//
//   npm run build:desktop && node tests/desktop/listening.ts 0.wav
//   node tests/android/listening.ts 0.wav
//
// The first one also takes the path of an installed Dogear.exe.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'

const TEXT = [
  'After early nightfall, the yellow lamps would light up',
  'here and there the squalid quarter of the brothels.',
]

/** Gives a lesson a text and a recording, since file choosers can't be filled in on Android. */
const change = (page: Page, sound: string | null, text: string) =>
  page.evaluate(
    async ({ sound, text }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const asked = indexedDB.open('dogear')
        asked.onsuccess = () => resolve(asked.result)
        asked.onerror = () => reject(asked.error)
      })
      const change = db.transaction(['lessons', 'recordings'], 'readwrite')
      let id = ''
      const lessons = change.objectStore('lessons').getAll()
      lessons.onsuccess = () => {
        const lesson = lessons.result.find(({ lang }) => lang === 'en')
        id = lesson.id
        const { cues: _, ...rest } = lesson
        change.objectStore('lessons').put({ ...rest, text })
        if (!sound) return
        const bytes = Uint8Array.from(atob(sound), (c) => c.charCodeAt(0))
        const blob = new Blob([bytes], { type: 'audio/wav' })
        change.objectStore('recordings').put({ lessonId: id, name: 'sound.wav', blob })
      }
      await new Promise((resolve, reject) => {
        change.oncomplete = resolve
        change.onabort = reject
      })
      db.close()
      return id
    },
    { sound, text },
  )

export async function listens(page: Page, wav: string, shoot: (name: string) => Promise<unknown>) {
  const say = (text: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${text}`)
  const lines = page.locator('.maker-lines .line')
  const open = async (text: string, sound: string | null) => {
    const id = await change(page, sound, text)
    await page.evaluate((id) => {
      location.hash = `#/subtitles/${id}`
      location.reload()
    }, id)
    await page.getByText('Let Dogear do it').waitFor()
  }
  /** Stops at once when the page shows a problem. */
  const finish = async (message: RegExp) => {
    const problem = page.getByRole('alert')
    const done = page.getByText(message)
    await done.or(problem).first().waitFor({ timeout: 900_000 })
    if (await problem.isVisible()) throw new Error(await problem.innerText())
  }

  // English has no starter story.
  await page.evaluate(() => {
    location.hash = '#/import'
  })
  await page.getByRole('textbox', { name: /^Text/ }).fill('Hello.')
  await page.getByRole('button', { name: /^Add and/ }).click()
  await page.locator('.text').waitFor()

  for (const which of ['The smaller one', 'The better one']) {
    await open('', readFileSync(wav).toString('base64'))
    await page.getByLabel(which).check()
    await page.getByRole('button', { name: 'Write down what is said' }).click()
    say(`${which}: started`)
    await finish(/some words will be wrong/)
    const found = (await lines.allInnerTexts()).join(' ').replaceAll('\n', ' ')
    say(`${which}: ${found}`)
    assert.match(found, /yellow lamps/i)
    await shoot(`listening-${which.split(' ')[1]}`)

    await open(TEXT.join('\n'), null)
    await page.getByText('Let Dogear do it').click()
    await page.getByLabel(which).check()
    await page.getByRole('button', { name: 'Time these lines' }).click()
    await finish(/Every line is timed\.$/)
    const times = await lines.locator('.when').allInnerTexts()
    say(`${which}: timed at ${times.join(' and ')}`)
    const [first = 99, second = 99] = times.map((t) => Number(t.split(':')[1]))
    assert(first < 1.5 && second > 2 && second < 5.5, 'The lines are timed wrong')
  }

  await page.evaluate(() => {
    location.hash = '#/settings'
  })
  for (const name of ['Remove Parakeet', 'Remove Whisper Small']) {
    await page.getByRole('button', { name }).click()
    await page.getByRole('button', { name }).waitFor({ state: 'detached' })
  }
  say('Removed both')
}
