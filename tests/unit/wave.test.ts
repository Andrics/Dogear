import { describe, expect, it } from 'vitest'
import { BARS, Loudness, stretches } from '../../src/lib/wave'

const steady = (length: number, level: number) => new Float32Array(length).fill(level)

describe('Loudness', () => {
  it('follows how loud each part is, whatever pieces the sound comes in', () => {
    const rate = 960
    const whole = new Loudness(2)
    whole.add(steady(rate, 0.5), rate, 0)
    whole.add(steady(rate, 0.25), rate, 1)
    const bars = whole.bars()
    expect(bars).toHaveLength(BARS)
    expect(bars.slice(0, BARS / 2)).toEqual(new Array(BARS / 2).fill(1))
    expect(bars.slice(BARS / 2)).toEqual(new Array(BARS / 2).fill(0.5))

    const pieces = new Loudness(2)
    for (let at = 0; at < 2 * rate; at += 7) {
      const size = Math.min(7, 2 * rate - at)
      const sound = Float32Array.from({ length: size }, (_, i) => (at + i < rate ? 0.5 : 0.25))
      pieces.add(sound, rate, at / rate)
    }
    expect(pieces.bars()).toEqual(bars)
  })

  it('leaves silence flat, and copes with sound past the end', () => {
    const quiet = new Loudness(1)
    quiet.add(steady(2000, 0), 1000, 0)
    expect(quiet.bars()).toEqual(new Array(BARS).fill(0))
  })
})

describe('stretches', () => {
  it('hears short recordings whole, and long ones here and there in every bar', () => {
    expect(stretches(599)).toBeNull()
    const hour = stretches(3600) ?? []
    expect(hour.reduce((n, [from, to]) => n + to - from, 0)).toBeLessThan(180)
    const bars = new Set(hour.map(([from]) => Math.floor((from / 3600) * BARS)))
    expect(bars.size).toBe(BARS)
    expect(hour.at(-1)?.[1]).toBeLessThan(3600)
  })
})
