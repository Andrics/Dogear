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
  updatedAt: number
}

export type Count = 'read' | 'saved' | 'known' | 'reviewed'

export interface Day {
  date: string
  read: number
  saved: number
  known: number
  reviewed: number
}

export function localDate(at: Date | number = Date.now()): string {
  const d = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** Steps through the calendar, so days when the clocks change don't matter. */
export function shiftDate(date: string, days: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number)
  return localDate(new Date(y, m - 1, d + days, 12))
}

/** Adds up the devices and fills in the empty days, oldest first. */
export function lastDays(activity: Activity[], count: number, today = localDate()): Day[] {
  const days = new Map<string, Day>()
  for (let i = count - 1; i >= 0; i--) {
    const date = shiftDate(today, -i)
    days.set(date, { date, read: 0, saved: 0, known: 0, reviewed: 0 })
  }
  for (const a of activity) {
    const day = days.get(a.date)
    if (!day) continue
    day.read += a.read
    day.saved += a.saved
    day.known += a.known
    day.reviewed += a.reviewed
  }
  return [...days.values()]
}

/** Days in a row with any reading or reviewing. Today only counts once something is done. */
export function streak(activity: Activity[], today = localDate()): number {
  const active = new Set(activity.filter((a) => a.read + a.reviewed > 0).map((a) => a.date))
  let date = active.has(today) ? today : shiftDate(today, -1)
  let days = 0
  while (active.has(date)) {
    days++
    date = shiftDate(date, -1)
  }
  return days
}
