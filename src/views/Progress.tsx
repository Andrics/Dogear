import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { db } from '../db'
import { language } from '../lib/languages'
import { type Day, lastDays, streak } from '../lib/progress'
import { isLearning, KNOWN } from '../lib/terms'
import { useSettings, useVocabulary } from '../store'

export function Progress() {
  const { lang, dailyGoal } = useSettings()
  const vocabulary = useVocabulary()
  const activity = useLiveQuery(() => db.activity.where('lang').equals(lang).toArray(), [lang])
  if (!activity) return null

  const words = [...vocabulary.all.values()]
  const known = words.filter((t) => t.status === KNOWN && t.parts.length === 1).length
  const learning = words.filter((t) => isLearning(t.status)).length
  const days = lastDays(activity, 30)
  const today = days.at(-1)?.read ?? 0
  const row = streak(activity)
  const total = activity.reduce((n, a) => n + a.read, 0)

  return (
    <main className="page">
      <h1>{language(lang).name} progress</h1>
      <section className="hero">
        <p>
          <strong>{known.toLocaleString()}</strong>
          words you know
        </p>
        <dl>
          <div>
            <dt>Learning now</dt>
            <dd>{learning.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Days in a row</dt>
            <dd>{row}</dd>
          </div>
          <div>
            <dt>Words read in all</dt>
            <dd>{total.toLocaleString()}</dd>
          </div>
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

      <ReadingChart days={days} />
    </main>
  )
}

const shortDate = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/** The next round number at or above a value, for the top of the axis. */
function roundUp(value: number): number {
  const size = 10 ** Math.floor(Math.log10(Math.max(value, 10)))
  return [1, 2, 5, 10].map((n) => n * size).find((n) => n >= value) ?? value
}

function ReadingChart({ days }: { days: Day[] }) {
  const [active, setActive] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  const max = roundUp(Math.max(...days.map((d) => d.read)))
  const day = active === null ? null : days[active]

  return (
    <section className="chart">
      <header className="page-head">
        <h2>Words read, last 30 days</h2>
        <button type="button" className="quiet" onClick={() => setTable(!table)}>
          {table ? 'Show chart' : 'Show as table'}
        </button>
      </header>
      {table ? (
        <table>
          <thead>
            <tr>
              <th>Day</th>
              <th>Read</th>
              <th>Saved</th>
              <th>New known</th>
              <th>Reviewed</th>
            </tr>
          </thead>
          <tbody>
            {days.toReversed().map((d) => (
              <tr key={d.date}>
                <th>{shortDate(d.date)}</th>
                <td>{d.read.toLocaleString()}</td>
                <td>{d.saved}</td>
                <td>{d.known}</td>
                <td>{d.reviewed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <p className="chart-readout" aria-live="polite">
            {day ? (
              <>
                <strong>{day.read.toLocaleString()} words</strong> on {shortDate(day.date)}
              </>
            ) : (
              <span className="hint">Point at a bar or tap it to see the day</span>
            )}
          </p>
          <div className="bars">
            <span className="grid-line top">{max.toLocaleString()}</span>
            <span className="grid-line middle">{(max / 2).toLocaleString()}</span>
            {days.map((d, i) => (
              <button
                key={d.date}
                type="button"
                aria-label={`${shortDate(d.date)}: ${d.read} words`}
                onPointerEnter={() => setActive(i)}
                onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
              >
                <i style={{ height: `${(d.read / max) * 100}%` }} />
              </button>
            ))}
          </div>
          <div className="axis">
            <span>{shortDate(days[0]?.date ?? '')}</span>
            <span>Today</span>
          </div>
        </>
      )}
    </section>
  )
}
