import { useLiveQuery } from 'dexie-react-hooks'
import { type CSSProperties, useState } from 'react'
import { FormCount } from '../components/FormCount'
import { db } from '../db'
import { language } from '../lib/languages'
import {
  duration,
  isActive,
  lastDays,
  lastMonths,
  lastWeeks,
  level,
  longestStreak,
  type Period,
  roundUp,
  roundUpTime,
  STUDIES,
  type Study,
  streak,
  totalTime,
} from '../lib/progress'
import { countKnown, isLearning, STATUS_NAMES, type Term } from '../lib/terms'
import { useSettings, useVocabulary } from '../store'

export function Stats() {
  const { lang, dailyGoal } = useSettings()
  const vocabulary = useVocabulary()
  const activity = useLiveQuery(() => db.activity.where('lang').equals(lang).toArray(), [lang])
  const finished = useLiveQuery(
    () =>
      db.lessons
        .where('lang')
        .equals(lang)
        .filter((l) => l.finishedAt > 0)
        .count(),
    [lang],
  )
  if (!activity || finished === undefined) return null

  const words = [...vocabulary.all.values()]
  const learning = words.filter((t) => isLearning(t.status))
  const today = lastDays(activity, 1)[0]?.read ?? 0

  return (
    <main className="page">
      <h1>{language(lang).name} stats</h1>
      <section className="hero">
        <p>
          <strong>{countKnown(words).toLocaleString()}</strong>
          words you know
          <small>Each form counts, like “go” and “went”</small>
        </p>
        <FormCount key={lang} lang={lang} terms={words} />
        <dl>
          <Fact name="Learning now" value={learning.length} />
          <Fact name="Days in a row" value={streak(activity)} />
          <Fact name="Most days in a row" value={longestStreak(activity)} />
          <Fact name="Lessons finished" value={finished} />
        </dl>
      </section>

      <section className="goal">
        <h2>Today</h2>
        <progress max={dailyGoal} value={Math.min(today, dailyGoal)} aria-label="Today's goal" />
        <p>
          {today >= dailyGoal
            ? `${today.toLocaleString()} words read. You reached your goal of ${dailyGoal.toLocaleString()}.`
            : `${today.toLocaleString()} of ${dailyGoal.toLocaleString()} words read.`}{' '}
          <a href="#/settings">Change goal</a>
        </p>
      </section>

      <History
        week={lastDays(activity, 7)}
        month={lastDays(activity, 30)}
        year={lastMonths(activity, 12)}
      />
      <Calendar days={lastWeeks(activity, 53)} goal={dailyGoal} />
      {learning.length > 0 && <Stages learning={learning} />}
    </main>
  )
}

function Fact({ name, value }: { name: string; value: number }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{value.toLocaleString()}</dd>
    </div>
  )
}

/** Shows a stored date, or a stored month when it has no day. */
function dateLabel(date: string, style: 'short' | 'long' = 'short'): string {
  const isMonth = date.length === 7
  return new Date(`${isMonth ? `${date}-01` : date}T12:00:00`).toLocaleDateString(undefined, {
    month: style,
    ...(!isMonth && { day: 'numeric' }),
    ...(isMonth && style === 'long' && { year: 'numeric' }),
  })
}

const STUDY_NAMES: Record<Study, string> = {
  reading: 'Reading',
  listening: 'Listening',
  watching: 'Watching',
  reviewing: 'Reviewing',
}

const number = (n: number) => n.toLocaleString()

const MEASURES = {
  time: { name: 'Time', of: (p: Period) => totalTime(p.time), show: duration },
  read: { name: 'Words read', of: (p: Period) => p.read, show: number },
  known: { name: 'New known words', of: (p: Period) => p.known, show: number },
  reviewed: { name: 'Reviews', of: (p: Period) => p.reviewed, show: number },
}
type Measure = keyof typeof MEASURES

const RANGES = { week: '7 days', month: '30 days', year: '12 months' }
type Range = keyof typeof RANGES

function History(props: Record<Range, Period[]>) {
  const [range, setRange] = useState<Range>('month')
  const [measure, setMeasure] = useState<Measure>('time')
  const [table, setTable] = useState(false)
  const periods = props[range]
  const total = (m: Measure) => periods.reduce((sum, p) => sum + MEASURES[m].of(p), 0)
  const untimed = total('time') === 0 && total('read') + total('reviewed') > 0

  return (
    <section className="chart">
      <header className="page-head">
        <h2>What you did</h2>
        <fieldset className="ranges">
          <legend className="sr-only">How far back</legend>
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>
              {RANGES[r]}
            </button>
          ))}
        </fieldset>
      </header>
      <fieldset className="measures">
        <legend className="sr-only">What the chart shows</legend>
        {(Object.keys(MEASURES) as Measure[]).map((m) => (
          <button key={m} type="button" aria-pressed={measure === m} onClick={() => setMeasure(m)}>
            <span>{MEASURES[m].name}</span>
            <strong>{MEASURES[m].show(total(m))}</strong>
          </button>
        ))}
      </fieldset>
      {table ? (
        <PeriodTable periods={periods} />
      ) : (
        <>
          <Bars key={`${range} ${measure}`} periods={periods} measure={measure} />
          {/* Below, so that the bars stay in place when it goes. */}
          {measure === 'time' && <TimeLegend periods={periods} />}
          {measure === 'time' && untimed && (
            <p className="hint">
              Dogear started keeping time in version 0.5.0, so what you did before has none.
            </p>
          )}
        </>
      )}
      <button type="button" className="link" onClick={() => setTable(!table)}>
        {table ? 'Show chart' : 'Show as table'}
      </button>
    </section>
  )
}

function TimeLegend({ periods }: { periods: Period[] }) {
  return (
    <ul className="chart-legend">
      {STUDIES.map((study) => (
        <li key={study}>
          <i className={`study-${study}`} />
          {STUDY_NAMES[study]}{' '}
          <strong>{duration(periods.reduce((sum, p) => sum + p.time[study], 0))}</strong>
        </li>
      ))}
    </ul>
  )
}

function Bars({ periods, measure }: { periods: Period[]; measure: Measure }) {
  const [active, setActive] = useState<number | null>(null)
  const { name, of, show } = MEASURES[measure]
  const most = Math.max(...periods.map(of))
  const max = measure === 'time' ? roundUpTime(most) : roundUp(most)
  const picked = active === null ? undefined : periods[active]
  const parts = STUDIES.filter((study) => picked && picked.time[study] > 0)

  return (
    <div>
      <p className="chart-readout" aria-live="polite">
        {picked ? (
          <>
            <strong>{show(of(picked))}</strong> {measure !== 'time' && `${name.toLowerCase()} `}
            {picked.date.length === 7 ? 'in' : 'on'} {dateLabel(picked.date, 'long')}
            {measure === 'time' && parts.length > 1 && (
              <span className="hint">
                {' '}
                {parts
                  .map((s) => `${STUDY_NAMES[s].toLowerCase()} ${duration(picked.time[s])}`)
                  .join(', ')}
              </span>
            )}
          </>
        ) : (
          <span className="hint">Point at a bar or tap it to see more</span>
        )}
      </p>
      <div className="bars">
        <span className="grid-line top">{show(max)}</span>
        <span className="grid-line middle">{show(max / 2)}</span>
        {periods.map((p, i) => (
          <button
            key={p.date}
            type="button"
            aria-label={`${dateLabel(p.date, 'long')}: ${show(of(p))}`}
            // Not when it enters, which also happens when the page scrolls under a resting mouse
            // to show the bar that was reached with the keyboard.
            onPointerMove={() => setActive(i)}
            onPointerDown={() => setActive(i)}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') setActive((now) => (now === i ? null : now))
            }}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
          >
            <span className="bar" style={{ height: `${(of(p) / max) * 100}%` }}>
              {measure === 'time' ? (
                STUDIES.filter((s) => p.time[s] > 0).map((s) => (
                  <i key={s} className={`study-${s}`} style={{ flexGrow: p.time[s] }} />
                ))
              ) : (
                <i style={{ flexGrow: 1 }} />
              )}
            </span>
          </button>
        ))}
      </div>
      <div className="axis">
        <span>{dateLabel(periods[0]?.date ?? '')}</span>
        <span>{periods.at(-1)?.date.length === 7 ? 'This month' : 'Today'}</span>
      </div>
    </div>
  )
}

function PeriodTable({ periods }: { periods: Period[] }) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>{periods[0]?.date.length === 7 ? 'Month' : 'Day'}</th>
            {STUDIES.map((study) => (
              <th key={study}>{STUDY_NAMES[study]}</th>
            ))}
            <th>Words read</th>
            <th>Saved</th>
            <th>New known</th>
            <th>Reviews</th>
          </tr>
        </thead>
        <tbody>
          {periods.toReversed().map((p) => (
            <tr key={p.date}>
              <th>{dateLabel(p.date)}</th>
              {STUDIES.map((study) => (
                <td key={study}>{duration(p.time[study])}</td>
              ))}
              <td>{p.read.toLocaleString()}</td>
              <td>{p.saved.toLocaleString()}</td>
              <td>{p.known.toLocaleString()}</td>
              <td>{p.reviewed.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** A square for each day of the past year, darker the closer it came to the goal. */
function Calendar({ days, goal }: { days: Period[]; goal: number }) {
  const [active, setActive] = useState<number | null>(null)
  const count = days.filter(isActive).length
  const picked = active === null ? undefined : days[active]
  const point = (target: EventTarget) => {
    const day = (target as HTMLElement).dataset.day
    setActive(day === undefined ? null : Number(day))
  }

  return (
    <section className="chart">
      <h2>Your days</h2>
      <p className="chart-readout">
        {picked ? (
          <>
            <strong>{dateLabel(picked.date, 'long')}</strong>{' '}
            {isActive(picked)
              ? [
                  totalTime(picked.time) > 0 && duration(totalTime(picked.time)),
                  picked.read > 0 && `${picked.read.toLocaleString()} words read`,
                  picked.reviewed > 0 && `${picked.reviewed.toLocaleString()} reviews`,
                ]
                  .filter(Boolean)
                  .join(', ')
              : 'nothing'}
          </>
        ) : (
          <>
            You studied on {count.toLocaleString()} {count === 1 ? 'day' : 'days'} in the past year
          </>
        )}
      </p>
      <div
        className="calendar"
        role="img"
        aria-label={`${count} active days in the past year`}
        onPointerOver={(e) => point(e.target)}
        onPointerDown={(e) => point(e.target)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
      >
        {days.map((day, i) => (
          <i key={day.date} data-day={i} className={`level-${level(day, goal)}`} />
        ))}
      </div>
      <div className="axis">
        <span className="scale">
          No study
          {[0, 1, 2, 3, 4].map((n) => (
            <i key={n} className={`level-${n}`} />
          ))}
          Twice your goal
        </span>
        <span>Today</span>
      </div>
    </section>
  )
}

/** Where the words being learned are on their way to known. */
function Stages({ learning }: { learning: Term[] }) {
  const stages = ([1, 2, 3, 4] as const).map((status) => ({
    status,
    count: learning.filter((t) => t.status === status).length,
  }))
  const most = Math.max(...stages.map((s) => s.count))
  return (
    <section className="chart">
      <h2>Words you're learning</h2>
      <ul className="stage-bars">
        {stages.map(({ status, count }) => (
          <li key={status} style={{ '--share': count / most } as CSSProperties}>
            <span>{STATUS_NAMES[status]}</span>
            <i />
            <strong>{count.toLocaleString()}</strong>
          </li>
        ))}
      </ul>
    </section>
  )
}
