import { describe, expect, it } from 'vitest'
import { clock, cueAt, cueBeside, loudness } from '../../src/lib/cues'

const cues = [
  { start: 1, end: 2 },
  { start: 4, end: 7 },
  { start: 6, end: 8 },
]

describe('cueAt', () => {
  it('finds the line being spoken, and none in between', () => {
    expect([0, 1, 1.9, 2, 3, 4].map((t) => cueAt(cues, t))).toEqual([-1, 0, 0, -1, -1, 1])
  })

  it('takes the line that started last when they overlap, in any order', () => {
    expect(cueAt(cues, 6.5)).toBe(2)
    expect(cueAt(cues.toReversed(), 6.5)).toBe(0)
  })

  it('can stay at a line until the next one starts', () => {
    expect([0, 3, 100].map((t) => cueAt(cues, t, true))).toEqual([-1, 0, 2])
  })
})

describe('cueBeside', () => {
  it('goes to the next line, and stays put after the last', () => {
    expect(cueBeside(cues, 0, 1)).toBe(1)
    expect(cueBeside(cues, 1, 1)).toBe(4)
    expect(cueBeside(cues, 9, 1)).toBe(9)
  })

  it('goes to the start of this line first, then to the one before', () => {
    expect(cueBeside(cues, 5.5, -1)).toBe(4)
    expect(cueBeside(cues, 4.2, -1)).toBe(1)
    expect(cueBeside(cues, 1.2, -1)).toBe(0)
  })
})

it('shows hours only when there are any', () => {
  expect([0, 65.9, 3661, Number.NaN].map(clock)).toEqual(['0:00', '1:05', '1:01:01', '0:00'])
})

describe('loudness', () => {
  it('is high where much is said, and zero in the pauses', () => {
    const lines = [
      { start: 0, end: 2 },
      { start: 4, end: 6 },
      { start: -1, end: -1 },
    ]
    expect(loudness(lines, [5, 20, 50], 8, 4)).toEqual([0.5, 0, 1, 0])
  })

  it('stays quiet when nothing is timed', () => {
    expect(loudness([{ start: -1, end: -1 }], [9], 8, 2)).toEqual([0, 0])
  })
})
