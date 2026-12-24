import { describe, expect, it } from 'vitest'
import { type Activity, lastDays, shiftDate, streak } from '../../src/lib/progress'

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
})
