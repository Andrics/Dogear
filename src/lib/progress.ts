/** The ways of studying that are timed, in the order they are shown. */
export const STUDIES = ['reading', 'listening', 'watching', 'reviewing'] as const
export type Study = (typeof STUDIES)[number]

/** What one device did in one language on one day. */
export interface Activity {
  /** `${lang}|${date}|${device}` */
  id: string
  lang: string
  /** Local calendar day, YYYY-MM-DD. */
  date: string
  device: string
  read: number
  saved: number
  known: number
  reviewed: number
  /** Seconds. Missing on days from before time was kept. */
  time?: Partial<Record<Study, number>>
  updatedAt: number
}

export type Count = 'read' | 'saved' | 'known' | 'reviewed'

/** A day or a month, with every device added up. */
export interface Period {
  /** YYYY-MM-DD, or YYYY-MM for a month. */
  date: string
  read: number
  saved: number
  known: number
  reviewed: number
  time: Record<Study, number>
}

/** A day with this much study counts, even when nothing new was read or reviewed. */
const ENOUGH = 5 * 60

export const totalTime = (time: Activity['time']) =>
  STUDIES.reduce((sum, study) => sum + (time?.[study] ?? 0), 0)

export function localDate(at: Date | number = Date.now()): string {
  const d = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

const calendarDay = (date: string) => {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number)
  return new Date(y, m - 1, d, 12)
}

/** Steps through the calendar, so days when the clocks change don't matter. */
export function shiftDate(date: string, days: number): string {
  const day = calendarDay(date)
  day.setDate(day.getDate() + days)
  return localDate(day)
}

function addUp(activity: Activity[], dates: string[], dateOf: (a: Activity) => string): Period[] {
  const periods = new Map<string, Period>()
  for (const date of dates) {
    const time = { reading: 0, listening: 0, watching: 0, reviewing: 0 }
    periods.set(date, { date, read: 0, saved: 0, known: 0, reviewed: 0, time })
  }
  for (const a of activity) {
    const period = periods.get(dateOf(a))
    if (!period) continue
    period.read += a.read
    period.saved += a.saved
    period.known += a.known
    period.reviewed += a.reviewed
    for (const study of STUDIES) period.time[study] += a.time?.[study] ?? 0
  }
  return [...periods.values()]
}

/** Adds up the devices and fills in the empty days, oldest first. */
export function lastDays(activity: Activity[], count: number, today = localDate()): Period[] {
  const dates = Array.from({ length: count }, (_, i) => shiftDate(today, i + 1 - count))
  return addUp(activity, dates, (a) => a.date)
}

/** The same for whole calendar months, ending with the current one. */
export function lastMonths(activity: Activity[], count: number, today = localDate()): Period[] {
  const now = calendarDay(today)
  const dates = Array.from({ length: count }, (_, i) =>
    localDate(new Date(now.getFullYear(), now.getMonth() + i + 1 - count, 1, 12)).slice(0, 7),
  )
  return addUp(activity, dates, (a) => a.date.slice(0, 7))
}

/** Whole weeks from Monday, the last one holding today. Days still to come are left out. */
export function lastWeeks(activity: Activity[], count: number, today = localDate()): Period[] {
  const sinceMonday = (calendarDay(today).getDay() + 6) % 7
  return lastDays(activity, (count - 1) * 7 + sinceMonday + 1, today)
}

export const isActive = (day: Pick<Activity, 'read' | 'reviewed' | 'time'>) =>
  day.read + day.reviewed > 0 || totalTime(day.time) >= ENOUGH

const activeDates = (activity: Activity[]) => new Set(activity.filter(isActive).map((a) => a.date))

/** Active days in a row. Today only counts once something is done. */
export function streak(activity: Activity[], today = localDate()): number {
  const active = activeDates(activity)
  let date = active.has(today) ? today : shiftDate(today, -1)
  let days = 0
  while (active.has(date)) {
    days++
    date = shiftDate(date, -1)
  }
  return days
}

export function longestStreak(activity: Activity[]): number {
  let longest = 0
  let days = 0
  let before = ''
  for (const date of [...activeDates(activity)].sort()) {
    days = before && shiftDate(before, 1) === date ? days + 1 : 1
    longest = Math.max(longest, days)
    before = date
  }
  return longest
}

/** How a day compares with the daily goal, from 0 for nothing to 4 for twice the goal. */
export function level(day: Period, goal: number): 0 | 1 | 2 | 3 | 4 {
  if (!isActive(day)) return 0
  if (day.read >= goal * 2) return 4
  if (day.read >= goal) return 3
  return day.read >= goal / 2 ? 2 : 1
}

/** The next round number at or above a value, for the top of an axis. */
export function roundUp(value: number): number {
  const size = 10 ** Math.floor(Math.log10(Math.max(value, 10)))
  return [1, 2, 5, 10].map((n) => n * size).find((n) => n >= value) ?? value
}

/** The same for seconds, so that the top and the middle are both easy to read. */
export function roundUpTime(seconds: number): number {
  const minutes = [10, 20, 30, 60].find((m) => m * 60 >= seconds)
  if (minutes) return minutes * 60
  const hours = seconds / 3600
  return ([2, 4, 6, 10].find((h) => h >= hours) ?? roundUp(hours)) * 3600
}

export function duration(seconds: number): string {
  if (seconds > 0 && seconds < 60) return '<1 min'
  const minutes = Math.floor(seconds / 60)
  const h = Math.floor(minutes / 60)
  if (h === 0) return `${minutes} min`
  return minutes % 60 === 0
    ? `${h.toLocaleString()} h`
    : `${h.toLocaleString()} h ${minutes % 60} min`
}
