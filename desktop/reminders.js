// When Dogear has something to say by itself, and how Windows is asked to start it for that.
// Only the rules are here. notifications.js follows them.

/** @typedef {'reminder' | 'update'} Kind */
/**
 * What the page last asked for.
 * @typedef {object} Plan
 * @property {{ time: string, days: number[], text: string } | null} reminder Sunday is day 0
 * @property {boolean} updates
 * @property {string} seen The newer version that the page has already shown
 * @property {string} studied The last day with enough study to need no reminder
 */

/** @type {Plan} */
export const NOTHING = { reminder: null, updates: false, seen: '', studied: '' }

const VERSION = /^\d+\.\d+\.\d+$/
const DAY = /^\d{4}-\d\d-\d\d$/

/** Keeps only what makes sense. @param {any} given @returns {Plan} */
export function readPlan(given) {
  const { reminder, updates, seen, studied } = given ?? {}
  const days = Array.isArray(reminder?.days)
    ? [0, 1, 2, 3, 4, 5, 6].filter((day) => reminder.days.includes(day))
    : []
  const sound = /^([01]\d|2[0-3]):[0-5]\d$/.test(reminder?.time) && days.length > 0
  return {
    reminder: sound
      ? { time: reminder.time, days, text: String(reminder.text ?? '').slice(0, 200) }
      : null,
    updates: updates === true,
    seen: VERSION.test(seen) ? seen : '',
    studied: DAY.test(studied) ? studied : '',
  }
}

/** @param {number} n */
const two = (n) => String(n).padStart(2, '0')
/** @param {Date} at */
const dateOf = (at) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
/** @param {Date} at */
const timeOf = (at) => `${two(at.getHours())}:${two(at.getMinutes())}`

/**
 * Windows catches up on a start it missed, as soon as the computer is on again. Later the same
 * day that is welcome, but not the next morning.
 * @param {Plan} plan @param {Date} now
 */
export function isReminderDue({ reminder, studied }, now) {
  if (!reminder?.days.includes(now.getDay())) return false
  return timeOf(now) >= reminder.time && studied !== dateOf(now)
}

/** The next time the clock shows this, as Windows wants it. @param {string} time @param {Date} now */
export function nextStart(time, now) {
  const day = new Date(now)
  // A start in the past would count as missed, and Windows would catch up on it at once.
  if (time <= timeOf(now)) day.setDate(day.getDate() + 1)
  return `${dateOf(day)}T${time}:00`
}

/** @param {string} text */
export const escapeXml = (text) =>
  text
    // XML has no way to write these.
    // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what has to go
    .replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/**
 * Describes a task for Windows' own scheduler, so that nothing of Dogear has to keep running.
 * @param {{ kind: Kind, program: string, start: string, days: number[] }} task
 */
export function taskXml({ kind, program, start, days }) {
  const on = days.map((day) => `<${DAYS[day]} />`).join('')
  // The program it starts may become the open Dogear, so it gets no time limit and the usual
  // priority, and it doesn't hold up the next start.
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>${kind === 'reminder' ? 'Shows your Dogear study reminder.' : 'Looks for a new version of Dogear.'} Turn it off in Dogear, under Settings.</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>${start}</StartBoundary>
      <ScheduleByWeek><WeeksInterval>1</WeeksInterval><DaysOfWeek>${on}</DaysOfWeek></ScheduleByWeek>
    </CalendarTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>Parallel</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeXml(program)}</Command>
      <Arguments>--notify=${kind}</Arguments>
    </Exec>
  </Actions>
</Task>
`
}

/** What Dogear was started for, when Windows' scheduler started it. @param {string[]} argv @returns {Kind | null} */
export function startedFor(argv) {
  if (argv.includes('--notify=reminder')) return 'reminder'
  return argv.includes('--notify=update') ? 'update' : null
}

/** @param {Kind} kind @param {string} title @param {string} body */
export const toastXml = (kind, title, body) =>
  `<toast launch="tag=${kind}"><visual><binding template="ToastGeneric"><text>${escapeXml(title)}</text><text>${escapeXml(body)}</text></binding></visual></toast>`
