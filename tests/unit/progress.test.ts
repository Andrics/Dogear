import { describe, expect, it } from 'vitest'
import {
  type Activity,
  duration,
  lastDays,
  lastMonths,
  lastWeeks,
  level,
  longestStreak,
  type Period,
  roundUpTime,
  shiftDate,
  streak,
} from '../../src/lib/progress'

const did = (date: string, read: number, device = 'a'): Activity => ({
  id: `es|${date}|${device}`,
  lang: 'es',
  date,
  device,
  read,
  saved: 0,
  known: 0,
  reviewed: 0,
  updatedAt: 0,
})

describe('shiftDate', () => {
  it('crosses months and years', () => {
    expect(shiftDate('2027-01-01', -1)).toBe('2026-12-31')
    expect(shiftDate('2028-02-28', 1)).toBe('2028-02-29')
  })
})

describe('lastDays', () => {
  it('fills empty days and adds up devices', () => {
    const days = lastDays([did('2026-03-02', 5), did('2026-03-02', 7, 'b')], 3, '2026-03-03')
    expect(days.map((d) => [d.date, d.read])).toEqual([
      ['2026-03-01', 0],
      ['2026-03-02', 12],
      ['2026-03-03', 0],
    ])
  })

  it('adds up time, also with days from before time was kept', () => {
    const timed = { ...did('2026-03-02', 5), time: { reading: 60, watching: 30 } }
    const [day] = lastDays([timed, did('2026-03-02', 7, 'b')], 1, '2026-03-02')
    expect(day?.time).toEqual({ reading: 60, listening: 0, watching: 30, reviewing: 0 })
  })
})

describe('lastMonths', () => {
  it('adds up whole months across a year', () => {
    const activity = [did('2025-12-31', 1), did('2026-01-01', 2), did('2026-01-31', 3)]
    expect(lastMonths(activity, 3, '2026-01-31').map((m) => [m.date, m.read])).toEqual([
      ['2025-11', 0],
      ['2025-12', 1],
      ['2026-01', 5],
    ])
  })
})

describe('lastWeeks', () => {
  it('starts on a Monday and ends today', () => {
    // 2026-03-04 is a Wednesday, and 2026-03-08 a Sunday.
    const wednesday = lastWeeks([], 2, '2026-03-04')
    expect([wednesday[0]?.date, wednesday.at(-1)?.date]).toEqual(['2026-02-23', '2026-03-04'])
    expect(lastWeeks([], 1, '2026-03-08')).toHaveLength(7)
  })
})

describe('longestStreak', () => {
  it('finds the longest run, whatever the order and device', () => {
    const activity = [
      did('2026-03-01', 1),
      did('2026-02-28', 1, 'b'),
      did('2026-02-28', 1),
      did('2026-03-02', 1),
      did('2026-03-05', 1),
    ]
    expect(longestStreak(activity)).toBe(3)
    expect(longestStreak([])).toBe(0)
  })
})

describe('level', () => {
  it('compares a day with the goal', () => {
    const at = (read: number) =>
      level(lastDays([did('2026-03-01', read)], 1, '2026-03-01')[0] as Period, 100)
    expect([0, 1, 50, 100, 200].map(at)).toEqual([0, 1, 2, 3, 4])
  })
})

describe('time', () => {
  it('is written in hours and minutes', () => {
    expect([0, 20, 60, 3599, 3600, 5400].map(duration)).toEqual([
      '0 min',
      '<1 min',
      '1 min',
      '59 min',
      '1 h',
      '1 h 30 min',
    ])
  })

  it('has a round axis at any size', () => {
    expect([0, 601, 3601, 7 * 3600, 11 * 3600].map((s) => roundUpTime(s) / 60)).toEqual([
      10, 20, 120, 600, 1200,
    ])
  })
})

describe('streak', () => {
  it('is not broken before today is over', () => {
    const activity = [did('2026-03-01', 1), did('2026-03-02', 1)]
    expect(streak(activity, '2026-03-02')).toBe(2)
    expect(streak(activity, '2026-03-03')).toBe(2)
    expect(streak(activity, '2026-03-04')).toBe(0)
  })

  it('ignores days when nothing was read or reviewed', () => {
    expect(streak([did('2026-03-01', 0)], '2026-03-01')).toBe(0)
  })

  it('counts a day of listening without new words, but not a glance', () => {
    const listened = { ...did('2026-03-01', 0), time: { listening: 300 } }
    const glanced = { ...did('2026-03-01', 0), time: { reading: 20 } }
    expect(streak([listened], '2026-03-01')).toBe(1)
    expect(streak([glanced], '2026-03-01')).toBe(0)
  })
})
