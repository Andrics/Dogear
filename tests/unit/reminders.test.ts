// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  isReminderDue,
  NOTHING,
  nextStart,
  readPlan,
  startedFor,
  taskXml,
  toastXml,
} from '../../desktop/reminders.js'

const every = [0, 1, 2, 3, 4, 5, 6]
const plan = (reminder: object, rest: object = {}) =>
  readPlan({ reminder: { time: '19:00', days: every, text: 'Read', ...reminder }, ...rest })
/** A Wednesday. */
const at = (time: string) => new Date(`2026-12-30T${time}:00`)

describe('what the page asks for', () => {
  it('is kept when it makes sense', () => {
    const given = {
      reminder: { time: '07:30', days: [6, 1], text: 'Read' },
      updates: true,
      seen: '1.2.3',
      studied: '2026-12-30',
    }
    expect(readPlan(given)).toEqual({ ...given, reminder: { ...given.reminder, days: [1, 6] } })
  })

  it('is nothing when it does not', () => {
    for (const given of [undefined, null, 'x', {}, { reminder: true, seen: '../1', studied: 3 }]) {
      expect(readPlan(given)).toEqual(NOTHING)
    }
    for (const time of ['24:00', '7:00', '19:00</StartBoundary>', undefined]) {
      expect(plan({ time }).reminder).toBeNull()
    }
    expect(plan({ days: [] }).reminder).toBeNull()
    expect(plan({ days: [7, '1'] }).reminder).toBeNull()
  })
})

describe('the reminder', () => {
  it('is due from its time until midnight', () => {
    expect(isReminderDue(plan({}), at('18:59'))).toBe(false)
    expect(isReminderDue(plan({}), at('19:00'))).toBe(true)
    expect(isReminderDue(plan({}), at('23:59'))).toBe(true)
    // Windows catching up the next morning.
    expect(isReminderDue(plan({}), at('00:05'))).toBe(false)
    expect(isReminderDue(NOTHING, at('19:00'))).toBe(false)
  })

  it('only comes on its days', () => {
    expect(isReminderDue(plan({ days: [3] }), at('19:00'))).toBe(true)
    expect(isReminderDue(plan({ days: [2, 4] }), at('19:00'))).toBe(false)
  })

  it('stays quiet after studying the same day', () => {
    expect(isReminderDue(plan({}, { studied: '2026-12-30' }), at('19:00'))).toBe(false)
    expect(isReminderDue(plan({}, { studied: '2026-12-29' }), at('19:00'))).toBe(true)
  })
})

describe("Windows' scheduler", () => {
  it('never starts in the past', () => {
    expect(nextStart('19:00', at('18:59'))).toBe('2026-12-30T19:00:00')
    expect(nextStart('19:00', at('19:00'))).toBe('2026-12-31T19:00:00')
    expect(nextStart('08:00', new Date('2026-12-31T09:00:00'))).toBe('2027-01-01T08:00:00')
  })

  it('gets a task for the chosen days, for a program in any folder', () => {
    const xml = taskXml({
      kind: 'reminder',
      program: 'D:\\Tom & Ana\\Dogear\\Dogear.exe',
      start: '2026-12-30T19:00:00',
      days: [0, 3],
    })
    expect(xml).toContain('<DaysOfWeek><Sunday /><Wednesday /></DaysOfWeek>')
    expect(xml).toContain('<Command>D:\\Tom &#38; Ana\\Dogear\\Dogear.exe</Command>')
    const argument = /<Arguments>(.*)<\/Arguments>/.exec(xml)?.[1] as string
    expect(startedFor(['Dogear.exe', argument])).toBe('reminder')
  })

  it('is told apart from the person opening Dogear', () => {
    expect(startedFor(['Dogear.exe', '--notify=update'])).toBe('update')
    expect(startedFor(['Dogear.exe'])).toBeNull()
    expect(startedFor(['Dogear.exe', '--notify=other'])).toBeNull()
  })
})

it('shows any words as they were typed', () => {
  expect(toastXml('reminder', '<b> & "x"\u0007', 'y')).toContain(
    '<text>&#60;b&#62; &#38; &#34;x&#34;</text>',
  )
})
