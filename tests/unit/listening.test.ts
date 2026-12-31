import { describe, expect, it } from 'vitest'
import { newLine } from '../../src/lib/subtitles'
import { applyTo } from '../../src/listening/job'
import { type Engine, listen, RATE, spread } from '../../src/listening/listen'
import { codeFor, modelsFor } from '../../src/listening/models'
import { Resampler } from '../../src/listening/resample'
import { linesFrom, matchLetters, timeLines, withoutLoops } from '../../src/listening/timing'

const seconds = (n: number) => new Int16Array(n * RATE)
async function* sound(length: number, part = 1) {
  for (let at = 0; at < length; at += part) yield seconds(Math.min(part, length - at))
}

/** Speech at these times, in seconds. What is heard is how long it was. */
function standIn(speech: [number, number][]) {
  let samples = 0
  const heard: number[] = []
  const engine: Engine = {
    async voice(part) {
      const before = samples
      samples += part?.length ?? 0
      return speech
        .map(([a, b]): [number, number] => [a * RATE, b * RATE])
        .filter(([, end]) => (part ? end > before && end <= samples : end > samples))
    },
    async hear(part) {
      heard.push(part.length / RATE)
      return { text: `Frase ${heard.length}.` }
    },
  }
  return { engine, heard }
}

describe('listening', () => {
  it('hears what is said, with a little around it', async () => {
    const { engine, heard } = standIn([
      [1, 5],
      [8, 12],
    ])
    const at: number[] = []
    const pieces = await listen(sound(13), engine, { lang: 'es', onProgress: (n) => at.push(n) })
    expect(pieces.map(({ start, end }) => [start, end])).toEqual([
      [1, 5],
      [8, 12],
    ])
    expect(heard.map((n) => Math.round(n * 10) / 10)).toEqual([4.3, 4.3])
    expect(at.at(-1)).toBe(13)
  })

  it('takes short speech together, but never too much', async () => {
    const speech = Array.from({ length: 60 }, (_, i): [number, number] => [i, i + 0.8])
    const { engine, heard } = standIn(speech)
    await listen(sound(61), engine, { lang: 'es' })
    expect(heard.length).toBeLessThan(30)
    expect(Math.max(...heard)).toBeLessThan(20.5)
    expect(heard.reduce((a, b) => a + b)).toBeGreaterThan(48)
  })

  it('listens to all of a song', async () => {
    const { engine, heard } = standIn([])
    await listen(sound(65), engine, { lang: 'es', music: true })
    expect(heard.reduce((a, b) => a + b)).toBeCloseTo(65)
    expect(Math.max(...heard)).toBeLessThanOrEqual(20)
  })

  it('goes by the time of each part of a word, when the model knows it', async () => {
    const { engine } = standIn([[1, 5]])
    engine.hear = async () => ({
      text: 'Hola mundo.',
      tokens: ['▁Ho', 'la', '▁mun', 'do', '.'],
      times: [0.15, 0.4, 3, 3.3, 3.5],
    })
    const pieces = await listen(sound(6), engine, { lang: 'es' })
    expect(pieces.map((p) => p.text).join('')).toBe('Hola mundo.')
    expect(pieces[2]?.start).toBeCloseTo(3.85)
    expect(linesFrom(pieces, 'es')).toMatchObject([{ text: 'Hola mundo.', start: 1 }])
  })

  it('stops', async () => {
    const { engine } = standIn([[1, 5]])
    const signal = AbortSignal.abort()
    await expect(listen(sound(6), engine, { lang: 'es', signal })).rejects.toThrow()
  })

  it('spreads a text over the parts it was said in, by its commas', () => {
    const parts = spread('Uno, dos tres cuatro.', [
      [0, 1],
      [5, 9],
    ])
    expect(parts.map((p) => p.text)).toEqual(['Uno,', ' dos tres cuatro.'])
    expect(parts[1]).toMatchObject({ start: 5, end: 9 })
  })
})

describe('writing lines', () => {
  it('stops a model that is stuck', () => {
    expect(withoutLoops(`Sí. ${'Gracias por ver. '.repeat(30)}`).length).toBeLessThan(45)
    expect(withoutLoops('ja ja ja ja ja')).toBe('ja ja ja ja ja')
  })

  it('keeps sentences that are apart in lines of their own', () => {
    const lines = linesFrom(
      [
        { text: 'buenos días', start: 1, end: 2 },
        { text: 'qué tal', start: 4, end: 5, apart: true },
      ],
      'es',
    )
    expect(lines.map((l) => l.text)).toEqual(['buenos días', 'qué tal'])
    expect(lines[1]).toMatchObject({ start: 4, end: 5 })
  })

  it('writes Japanese without spaces', () => {
    const [line] = linesFrom(
      [
        { text: '猫が', start: 0, end: 1 },
        { text: '好きです。', start: 1, end: 2 },
      ],
      'ja',
    )
    expect(line?.text).toBe('猫が好きです。')
  })
})

describe('timing a text', () => {
  const pieces = [
    { text: 'el gato fa al mercado', start: 1, end: 3 },
    { text: 'conpra un libro', start: 4, end: 6 },
    { text: 'y vuelve a casa', start: 8, end: 9 },
  ]

  it('finds lines that were heard a little wrong', () => {
    const { cues, heard } = timeLines(
      ['El gato va al mercado.', '¡Compra un libro!', 'Y vuelve a casa.'],
      pieces,
    )
    expect(heard).toBeGreaterThan(0.9)
    expect(cues.map((c) => Math.round(c?.start ?? -1))).toEqual([1, 4, 8])
    expect(cues.map((c) => Math.round(c?.end ?? -1))).toEqual([3, 6, 9])
  })

  it('leaves out what nobody said', () => {
    const { cues } = timeLines(
      ['El gato va al mercado.', 'Compra un libro.', 'Y vuelve a casa.', 'Fin, por Juan Pérez'],
      pieces,
    )
    expect(cues[3]).toBeNull()
  })

  it('refuses a text that is about something else', () => {
    const lines = ['Mi abuela cocinaba sopa de pescado cada viernes por la noche.']
    expect(() =>
      applyTo(
        lines.map((l) => newLine(l)),
        [{ text: 'hoy llueve', start: 0, end: 1 }],
        'time',
        'es',
      ),
    ).toThrow(/nothing was changed/)
  })

  it('is quick for a whole film', () => {
    const word = (i: number) => ((i * 7919) % 46656).toString(36).padStart(3, 'x')
    const text = Array.from({ length: 20_000 }, (_, i) => word(i)).join('')
    const before = performance.now()
    const wrong = [...text].map((c, i) => (i % 9 ? c : 'q'))
    const pairs = matchLetters([...text], wrong)
    expect(pairs.length).toBeGreaterThan(text.length * 0.8)
    expect(pairs.filter(([a, b]) => a === b).length / pairs.length).toBeGreaterThan(0.95)
    expect(performance.now() - before).toBeLessThan(10_000)
  })
})

describe('changing the rate', () => {
  it.each([8000, 16000, 44100, 48000])('keeps a tone of %i samples a second', (rate) => {
    const resampler = new Resampler(rate)
    const tone = Float32Array.from({ length: rate * 2 }, (_, i) =>
      Math.sin((2 * Math.PI * 440 * i) / rate),
    )
    const out: number[] = []
    // In uneven parts, as decoders do.
    for (let at = 0; at < tone.length; at += 1021)
      out.push(...resampler.push(tone.slice(at, at + 1021)))
    out.push(...resampler.push(null))
    expect(Math.abs(out.length - 2 * RATE)).toBeLessThan(5)
    const middle = out.slice(RATE / 2, RATE * 1.5)
    const crossings = middle.filter((n, i) => i > 0 && (middle[i - 1] as number) < 0 && n >= 0)
    expect(Math.abs(crossings.length - 440)).toBeLessThanOrEqual(1)
    expect(Math.max(...middle) / 32768).toBeCloseTo(1, 1)
  })
})

it('picks a model by language and memory', () => {
  expect(modelsFor('es', 16e9)).toEqual(['parakeet', 'small'])
  expect(modelsFor('ja', 16e9)).toEqual(['turbo', 'small'])
  expect(modelsFor('ja', 4e9)[0]).toBe('small')
  expect(codeFor('nb')).toBe('no')
})
