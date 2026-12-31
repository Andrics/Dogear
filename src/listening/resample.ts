import { RATE } from './listen.ts'

/** How many waves of the finer sound go into each side of a sample. More is cleaner and slower. */
const WAVES = 8

/** Turns sound of any rate into what the models want, as it comes in. */
export class Resampler {
  #step: number
  #filter: Float32Array
  #reach: number
  #each: number
  /** The end of what came in before, which later samples still need. */
  #held: Float32Array
  /** Where the next sample is taken, counted from the start of `held`. */
  #at: number

  constructor(rate: number) {
    this.#step = rate / RATE
    // Going down, everything too high for the lower rate has to go, or it comes back as noise.
    const width = Math.max(1, this.#step)
    this.#reach = Math.ceil(WAVES * width)
    // The filter is worked out for this many places between two samples.
    this.#each = 64
    this.#filter = Float32Array.from({ length: this.#reach * this.#each + 2 }, (_, i) => {
      const x = i / this.#each / width
      if (x >= WAVES) return 0
      const wave = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
      return (wave * (0.5 + 0.5 * Math.cos((Math.PI * x) / WAVES))) / width
    })
    this.#held = new Float32Array(this.#reach)
    this.#at = this.#reach
  }

  /** Without sound, it hands over what is left. */
  push(sound: Float32Array | null): Int16Array {
    const added = sound ?? new Float32Array(this.#reach)
    const all = new Float32Array(this.#held.length + added.length)
    all.set(this.#held)
    all.set(added, this.#held.length)
    const reach = this.#reach
    const count = Math.max(0, Math.ceil((all.length - reach - this.#at) / this.#step))
    const out = new Int16Array(count)
    for (let n = 0; n < count; n++) {
      const at = this.#at + n * this.#step
      const middle = Math.floor(at)
      let sum = 0
      for (let i = middle - reach + 1; i <= middle + reach; i++) {
        const place = Math.round(Math.abs(at - i) * this.#each)
        sum += (all[i] ?? 0) * (this.#filter[place] ?? 0)
      }
      out[n] = Math.max(-32768, Math.min(32767, Math.round(sum * 32767)))
    }
    const next = this.#at + count * this.#step
    const from = Math.max(0, Math.floor(next) - reach)
    this.#held = all.slice(from)
    this.#at = next - from
    return out
  }
}
