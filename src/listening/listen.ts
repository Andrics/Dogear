// Listening to a recording from start to end. It works the same in both apps and in the tests:
// only finding speech and understanding it is up to the engine.
import { language } from '../lib/languages.ts'
import { type Piece, withoutLoops } from './timing.ts'

/** Samples in a second. Every model wants the same. */
export const RATE = 16000

export interface Heard {
  text: string
  /** Parts of words with the moment each one starts, from models that know. In seconds. */
  tokens?: string[]
  times?: number[]
}

export interface Engine {
  /** Takes the next part of the sound. Answers with where speech was, as numbers of samples. */
  voice(sound: Int16Array | null): Promise<[start: number, end: number][]>
  hear(sound: Int16Array): Promise<Heard>
}

/** Speech with shorter silences than this is understood together, which helps the model. */
const PAUSE = 0.5
/** Parts are longer than this when they can be, and never longer than `LONGEST`. */
const ENOUGH = 8
export const LONGEST = 20
/** Beginnings and ends of words are soft, and are easily taken for silence. */
const MARGIN = 0.15
/** A longer silence ends a sentence, whatever the text says. */
const SENTENCE_BREAK = 2

/** Keeps the sound that is still needed, and lets go of the rest. */
class Sound {
  #parts: Int16Array[] = []
  /** The first sample that is still here, and one past the last. */
  from = 0
  to = 0

  add(part: Int16Array) {
    this.#parts.push(part)
    this.to += part.length
  }

  slice(start: number, end: number): Int16Array {
    const out = new Int16Array(Math.max(0, Math.min(end, this.to) - start))
    let at = this.from
    for (const part of this.#parts) {
      const [a, b] = [Math.max(start, at), Math.min(end, at + part.length)]
      if (a < b) out.set(part.subarray(a - at, b - at), a - start)
      at += part.length
    }
    return out
  }

  forget(before: number) {
    for (;;) {
      const first = this.#parts[0]
      if (!first || this.from + first.length > before) return
      this.#parts.shift()
      this.from += first.length
    }
  }
}

/** Where a piece of music is quietest, to cut it there. */
function quietest(sound: Int16Array): number {
  const frame = RATE / 20
  let [best, at] = [Number.POSITIVE_INFINITY, sound.length]
  for (let i = 0; i + frame <= sound.length; i += frame) {
    let loud = 0
    for (let n = i; n < i + frame; n++) loud += Math.abs(sound[n] as number)
    // Later is better, since longer parts are understood better.
    if (loud <= best) [best, at] = [loud, i + frame / 2]
  }
  return at
}

function piecesOf(heard: Heard, start: number, end: number, unspaced: boolean): Piece[] {
  const text = withoutLoops(heard.text.trim())
  if (!/[\p{L}\p{N}]/u.test(text)) return []
  const { tokens = [], times = [] } = heard
  if (tokens.length === 0 || tokens.length !== times.length || text !== heard.text.trim()) {
    return [{ text, start, end }]
  }
  return tokens.map((token, i) => {
    const from = Math.min(end, start + (times[i] as number))
    // The next one starts where this one ends, but nobody takes a second for one syllable.
    const next = Math.min(end, start + (times[i + 1] ?? end - start), from + (unspaced ? 0.5 : 0.8))
    const written = token.replaceAll('▁', ' ')
    return { text: i === 0 ? written.trimStart() : written, start: from, end: Math.max(from, next) }
  })
}

export interface Listening {
  lang: string
  /** Singing over music isn't found as speech, so the whole recording is listened to. */
  music?: boolean
  signal?: AbortSignal
  /** How far it is, in seconds. */
  onProgress?: (at: number) => void
}

/** Everything that is said in a recording, in order. */
export async function listen(
  source: AsyncIterable<Int16Array>,
  engine: Engine,
  { lang, music, signal, onProgress }: Listening,
): Promise<Piece[]> {
  const unspaced = !!language(lang).unspaced
  const sound = new Sound()
  const pieces: Piece[] = []
  let last = Number.NEGATIVE_INFINITY

  const understand = async (from: number, to: number) => {
    signal?.throwIfAborted()
    const margin = music ? 0 : MARGIN * RATE
    const first = Math.max(sound.from, Math.round(from - margin))
    const heard = await engine.hear(sound.slice(first, Math.round(to + margin)))
    // Tokens count from the start of what was sent, and everything else from where speech starts.
    const exact = !!heard.tokens?.length && heard.tokens.length === heard.times?.length
    const found = piecesOf(heard, (exact ? first : from) / RATE, to / RATE, unspaced)
    // Two sentences aren't always apart in the text, and then only the silence tells.
    const [opening] = found
    if (opening) {
      if (opening.start - last > SENTENCE_BREAK) opening.apart = true
      if (!unspaced && !/^\s/.test(opening.text)) opening.text = ` ${opening.text}`
      last = (found.at(-1) as Piece).end
      pieces.push(...found)
    }
    onProgress?.(to / RATE)
  }

  /** Speech that waits for more of it. */
  let waiting: [number, number] | null = null
  const take = async (stretches: [number, number][]) => {
    for (const [start, end] of stretches) {
      if (waiting) {
        const long = (end - waiting[0]) / RATE
        const silence = (start - waiting[1]) / RATE
        const had = (waiting[1] - waiting[0]) / RATE
        if (long <= LONGEST && silence < PAUSE && had < ENOUGH) {
          waiting = [waiting[0], end]
          continue
        }
        await understand(...waiting)
      }
      waiting = [start, end]
    }
    sound.forget((waiting?.[0] ?? sound.to - LONGEST * 2 * RATE) - RATE)
  }

  for await (const part of source) {
    signal?.throwIfAborted()
    sound.add(part)
    if (!music) {
      await take(await engine.voice(part))
      continue
    }
    while (sound.to - (waiting?.[0] ?? 0) >= LONGEST * RATE) {
      const from: number = waiting?.[0] ?? 0
      const early = from + (LONGEST / 2) * RATE
      const cut = early + quietest(sound.slice(early, from + LONGEST * RATE))
      await understand(from, cut)
      waiting = [cut, cut]
      sound.forget(cut)
    }
  }
  if (!music) {
    await take(await engine.voice(null))
    if (waiting) await understand(...(waiting as [number, number]))
  } else if (sound.to - (waiting?.[0] ?? 0) > RATE / 2) {
    await understand(waiting?.[0] ?? 0, sound.to)
  }
  onProgress?.(sound.to / RATE)
  return pieces
}
