import { useEffect, useState } from 'react'
import { toast, toastError } from '../components/Toast'
import { language } from '../lib/languages'
import { notifier } from '../notifications'
import { isNative } from '../platform'
import { type Settings, updateSettings, useSettings } from '../store'

const DAYS = [
  [1, 'Monday'],
  [2, 'Tuesday'],
  [3, 'Wednesday'],
  [4, 'Thursday'],
  [5, 'Friday'],
  [6, 'Saturday'],
  [0, 'Sunday'],
] as const

const set = (change: Partial<Settings>) => void updateSettings(change).catch(toastError)

export function NotificationSettings() {
  const settings = useSettings()
  const { reminder, reminderTime, reminderDays, reminderText, notifyUpdates, lang } = settings
  const [blocked, setBlocked] = useState(false)
  const wanted = reminder || notifyUpdates

  useEffect(() => {
    if (!wanted && !blocked) return
    const look = () => {
      if (!document.hidden) {
        notifier?.allowed?.().then((allowed) => setBlocked(!allowed), toastError)
      }
    }
    look()
    // The person may be back from the phone's settings.
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [wanted, blocked])

  if (!notifier) return null

  const turn = async (change: Partial<Settings>, on: boolean) => {
    if (on && notifier?.allow && !(await notifier.allow())) return setBlocked(true)
    await updateSettings(change)
  }

  return (
    <section className="settings" aria-label="Notifications">
      <h2>Notifications</h2>
      {blocked && (
        <div className="panel-row" role="alert">
          <p>Your phone doesn't let Dogear show notifications.</p>
          <button type="button" onClick={() => notifier?.openSettings?.().catch(toastError)}>
            Open the phone's settings
          </button>
        </div>
      )}
      <label className="setting">
        <span>
          Remind me to study
          <small>
            Also while Dogear is closed. Days when you have already studied stay quiet.
            {isNative && ' To save battery, your phone may show it a little later.'}
          </small>
        </span>
        <input
          type="checkbox"
          checked={reminder}
          onChange={(e) => {
            const on = e.target.checked
            turn({ reminder: on }, on).catch(toastError)
          }}
        />
      </label>
      {reminder && (
        <div className="setting-more reminder">
          <label>
            At
            <input
              type="time"
              value={reminderTime}
              // It is empty while a time is being typed.
              onChange={(e) => e.target.value && set({ reminderTime: e.target.value })}
            />
          </label>
          <fieldset className="days">
            <legend className="sr-only">Days</legend>
            {DAYS.map(([day, name]) => {
              const on = reminderDays.includes(day)
              return (
                <button
                  key={day}
                  type="button"
                  aria-label={name}
                  aria-pressed={on}
                  // Without any day there would be no reminder. The switch is for that.
                  disabled={on && reminderDays.length === 1}
                  onClick={() =>
                    set({
                      reminderDays: on
                        ? reminderDays.filter((d) => d !== day)
                        : [...reminderDays, day],
                    })
                  }
                >
                  {name.slice(0, 2)}
                </button>
              )
            })}
          </fieldset>
          <label className="reminder-text">
            What it says
            <input
              type="text"
              maxLength={100}
              placeholder={`Time for some ${language(lang).name}`}
              value={reminderText}
              onChange={(e) => set({ reminderText: e.target.value })}
            />
          </label>
          <button
            type="button"
            onClick={() =>
              notifier
                ?.example()
                .then(
                  (shown) =>
                    shown ||
                    toast(
                      isNative
                        ? "Your phone didn't show it. Look at its notification settings."
                        : "Windows didn't show it. Look under Notifications in its settings.",
                    ),
                )
                .catch(toastError)
            }
          >
            Show me one now
          </button>
        </div>
      )}
      <label className="setting">
        <span>
          Tell me about new versions
          <small>Also while Dogear is closed. This asks GitHub once a day.</small>
        </span>
        <input
          type="checkbox"
          checked={notifyUpdates}
          onChange={(e) => {
            const on = e.target.checked
            turn({ notifyUpdates: on }, on).catch(toastError)
          }}
        />
      </label>
    </section>
  )
}
