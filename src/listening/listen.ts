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
  voice(sound: Int16Array | null): Promise<Stretch[]>
  hear(sound: Int16Array): Promise<Heard>
}

/** Speech with shorter silences than this is understood together, which helps the model. */
const PAUSE = 0.5
/** Parts are longer than this when they can be, and never longer than `LONGEST`. */
const ENOUGH = 3
export const LONGEST = 20
/** Beginnings and ends of words are soft, and are easily taken for silence. */
const MARGIN = 0.15
/** A longer silence ends a line, whatever the text says. */
const LINE_BREAK = 0.7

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

type Stretch = [start: number, end: number]

/**
 * Where to cut a text that was said with pauses in it: at punctuation close to where the pause
 * should be, going by how long each part took, or else between two words.
 */
function cutAt(text: string, ideal: number, from: number): number {
  let [best, at] = [Number.POSITIVE_INFINITY, Math.max(from, Math.round(ideal))]
  for (let i = from + 1; i < text.length; i++) {
    const before = text[i - 1] as string
    const weight = /[.!?。！？…]/.test(before) ? 0.4 : /[,;:、，；：]/.test(before) ? 0.7 : 1
    if (weight === 1 && !/\s/.test(before)) continue
    const far = Math.abs(i - ideal) * weight
    if (far < best) [best, at] = [far, i]
  }
  // Far from everything, the best guess is the exact place.
  return best > text.length / 4 ? Math.max(from, Math.round(ideal)) : at
}

/** Spreads a text over the stretches in which it was said. */
export function spread(text: string, stretches: Stretch[]): Piece[] {
  const all = stretches.reduce((n, [start, end]) => n + end - start, 0)
  let from = 0
  let said = 0
  return stretches.flatMap(([start, end], i) => {
    said += end - start
    const to =
      i === stretches.length - 1 ? text.length : cutAt(text, (text.length * said) / all, from)
    const part = text.slice(from, to)
    const piece = { text: part, start, end, ...(from > 0 && { joined: true }) }
    from = to
    return part.trim() ? [piece] : []
  })
}

/** `start` is where the sound that was heard starts, and `stretches` where the speech in it is. */
function piecesOf(heard: Heard, start: number, stretches: Stretch[], unspaced: boolean): Piece[] {
  const text = withoutLoops(heard.text.trim())
  if (!/[\p{L}\p{N}]/u.test(text)) return []
  const { tokens = [], times = [] } = heard
  if (tokens.length === 0 || tokens.length !== times.length || text !== heard.text.trim()) {
    return spread(text, stretches)
  }
  const end = stretches.at(-1)?.[1] ?? start
  return tokens.map((token, i) => {
    const from = Math.min(end, start + (times[i] as number))
    // The next one starts where this one ends, but nobody takes a second for one syllable.
    const next = Math.min(end, start + (times[i + 1] ?? end - start), from + (unspaced ? 0.5 : 0.8))
    const written = token.replaceAll('▁', ' ')
    return {
      text: i === 0 ? written.trimStart() : written,
      start: from,
      end: Math.max(from, next),
      ...(i > 0 && { joined: true }),
    }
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

  const understand = async (stretches: Stretch[]) => {
    signal?.throwIfAborted()
    const from = stretches[0]?.[0] ?? 0
    const to = stretches.at(-1)?.[1] ?? from
    const margin = music ? 0 : MARGIN * RATE
    const first = Math.max(sound.from, Math.round(from - margin))
    const heard = await engine.hear(sound.slice(first, Math.round(to + margin)))
    const seconds = stretches.map(([a, b]): Stretch => [a / RATE, b / RATE])
    const found = piecesOf(heard, first / RATE, seconds, unspaced)
    const [opening] = found
    if (opening) {
      // Two sentences aren't always apart in the text, and then only the silence tells.
      if (opening.start - last > LINE_BREAK) opening.apart = true
      last = (found.at(-1) as Piece).end
      pieces.push(...found)
    }
    onProgress?.(to / RATE)
  }

  /** Speech that waits for more of it. */
  let waiting: Stretch[] = []
  const take = async (stretches: Stretch[]) => {
    for (const [start, end] of stretches) {
      const [first, latest] = [waiting[0], waiting.at(-1)]
      if (first && latest) {
        const long = (end - first[0]) / RATE
        const silence = (start - latest[1]) / RATE
        const had = (latest[1] - first[0]) / RATE
        if (long > LONGEST || silence >= PAUSE || had >= ENOUGH) {
          await understand(waiting)
          waiting = []
        }
      }
      waiting.push([start, end])
    }
    sound.forget((waiting[0]?.[0] ?? sound.to - LONGEST * 2 * RATE) - RATE)
  }
  /** Where the music goes on. */
  let from = 0

  for await (const part of source) {
    signal?.throwIfAborted()
    sound.add(part)
    if (!music) {
      await take(await engine.voice(part))
      continue
    }
    while (sound.to - from >= LONGEST * RATE) {
      const early = from + (LONGEST / 2) * RATE
      const cut = early + quietest(sound.slice(early, from + LONGEST * RATE))
      await understand([[from, cut]])
      from = cut
      sound.forget(cut)
    }
  }
  if (!music) {
    await take(await engine.voice(null))
    if (waiting.length > 0) await understand(waiting)
  } else if (sound.to - from > RATE / 2) await understand([[from, sound.to]])
  onProgress?.(sound.to / RATE)
  return pieces
}
