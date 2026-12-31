/** How many bars a recording is drawn with. */
export const BARS = 96
/** Longer recordings are only heard here and there, or a phone would be busy for minutes. */
const WHOLE = 10 * 60
/** How often and how long to listen for each bar of those, in seconds. */
const LISTENS = 4
const LISTEN = 0.4

/** The stretches of a recording to listen to, or null for all of it. */
export function stretches(length: number): [from: number, to: number][] | null {
  if (length <= WHOLE) return null
  const step = length / (BARS * LISTENS)
  return Array.from({ length: BARS * LISTENS }, (_, i) => [
    i * step + (step - LISTEN) / 2,
    i * step + (step + LISTEN) / 2,
  ])
}

/** Adds up how loud a recording is in each of its equal parts, as its sound comes in. */
export class Loudness {
  #energy = new Float64Array(BARS)
  #count = new Float64Array(BARS)
  #length: number

  constructor(length: number) {
    this.#length = length
  }

  /** Sound that starts at a moment, in seconds. */
  add(sound: Float32Array, rate: number, from: number) {
    const perBar = (this.#length * rate) / BARS
    const start = from * rate
    for (let i = 0; i < sound.length; ) {
      const bar = Math.max(0, Math.min(BARS - 1, Math.floor((start + i) / perBar)))
      const end =
        bar === BARS - 1
          ? sound.length
          : Math.max(i + 1, Math.min(sound.length, Math.ceil((bar + 1) * perBar - start)))
      let sum = 0
      for (let n = i; n < end; n++) sum += (sound[n] as number) ** 2
      this.#energy[bar] = (this.#energy[bar] as number) + sum
      this.#count[bar] = (this.#count[bar] as number) + end - i
      i = end
    }
  }

  /** From 0 for silence to 1 for the loudest part so far. */
  bars(): number[] {
    const loud = Array.from(this.#energy, (sum, i) => Math.sqrt(sum / (this.#count[i] || 1)))
    const most = Math.max(...loud)
    // Quieter than any voice, such as the hiss of an empty recording.
    if (most < 1e-4) return loud.map(() => 0)
    return loud.map((n) => Math.round((100 * n) / most) / 100)
  }
}
