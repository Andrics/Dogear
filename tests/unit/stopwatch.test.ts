import { describe, expect, it } from 'vitest'
import { IDLE_AFTER, LONGEST_GAP, Stopwatch } from '../../src/lib/stopwatch'

const SECOND = 1000
const run = (watch: Stopwatch, from: number, to: number) => {
  for (let now = from + 10 * SECOND; now <= to; now += 10 * SECOND) watch.step(now)
}

describe('Stopwatch', () => {
  it('stops when nobody touches the page, and goes on at the next touch', () => {
    const watch = new Stopwatch(0, true, false)
    run(watch, 0, 10 * IDLE_AFTER)
    expect(watch.take()).toBe(IDLE_AFTER / SECOND)
    watch.touch(10 * IDLE_AFTER)
    run(watch, 10 * IDLE_AFTER, 10 * IDLE_AFTER + 30 * SECOND)
    expect(watch.take()).toBe(30)
  })

  it('leaves out reading while the page is hidden', () => {
    const watch = new Stopwatch(0, true, false)
    watch.show(20 * SECOND, false)
    watch.show(60 * SECOND, true)
    watch.step(65 * SECOND)
    expect(watch.take()).toBe(25)
  })

  it('counts what plays, untouched and out of sight', () => {
    const watch = new Stopwatch(0, false, true)
    run(watch, 0, 3 * IDLE_AFTER)
    expect(watch.take()).toBe((3 * IDLE_AFTER) / SECOND)
  })

  it('does not count a night asleep, or a clock set back', () => {
    const watch = new Stopwatch(0, true, true)
    watch.step(8 * 3600 * SECOND)
    expect(watch.take()).toBe(LONGEST_GAP / SECOND)
    watch.step(0)
    expect(watch.take()).toBe(0)
  })

  it('loses nothing to rounding', () => {
    const watch = new Stopwatch(0, true, true)
    let seconds = 0
    for (let now = 400; now <= 40_000; now += 400) {
      watch.step(now)
      seconds += watch.take()
    }
    expect(seconds).toBe(40)
  })
})
