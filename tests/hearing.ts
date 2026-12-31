import type { Page } from '@playwright/test'

type Ears = { analyser?: AnalyserNode }

/** Listens to what goes to the speakers by way of Web Audio, from now on. */
export const listenIn = (page: Page) =>
  page.evaluate(() => {
    const ears: Ears = {}
    Object.assign(window, { ears })
    const connect = AudioNode.prototype.connect as (to: AudioNode, ...rest: number[]) => AudioNode
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode, ...rest: number[]) {
      if (to === this.context.destination) {
        ears.analyser ??= new AnalyserNode(this.context, {
          fftSize: 16384,
          smoothingTimeConstant: 0,
        })
        connect.call(this, ears.analyser)
      }
      return connect.call(this, to, ...rest)
    } as typeof AudioNode.prototype.connect
  })

/** The strongest tone of the last third of a second in Hz, or 0 in silence. */
export const heard = (page: Page) =>
  page.evaluate(() => {
    const { analyser } = (window as unknown as { ears: Ears }).ears
    if (!analyser) return 0
    const levels = new Float32Array(analyser.frequencyBinCount)
    analyser.getFloatFrequencyData(levels)
    const most = Math.max(...levels)
    if (most < -70) return 0
    return Math.round((levels.indexOf(most) * analyser.context.sampleRate) / analyser.fftSize)
  })

/** Plays the test video slower in one of the apps, whose tone of 440 Hz must not get lower. */
export async function playsSlower(page: Page) {
  await listenIn(page)
  await page.getByLabel('Speed').selectOption('0.7')
  await page.getByLabel('Position').fill('0')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  let tone = 0
  for (let i = 0; i < 20 && Math.abs(tone - 440) > 12; i++) {
    await page.waitForTimeout(400)
    tone = await heard(page)
  }
  if (Math.abs(tone - 440) > 12) throw new Error(`A slower video sounds at ${tone} Hz, not 440`)
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByLabel('Speed').selectOption('1')
  await page.getByLabel('Position').fill('0')
  console.log('A slower video kept its pitch')
}
