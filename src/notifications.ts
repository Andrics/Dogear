// Notifications in the Windows and Android apps. The page only says what it wants. The apps
// decide when the moment has come, because that is mostly while the page is closed.
import { registerPlugin } from '@capacitor/core'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect } from 'react'
import { toastError } from './components/Toast'
import { db } from './db'
import { language } from './lib/languages'
import { isActive, localDate } from './lib/progress'
import { isNative } from './platform'
import { go } from './router'
import { useSettings } from './store'
import { checkForUpdates, useUpdates } from './updates'

/** The apps check this again when they read it, in reminders.js and Notices.java. */
interface Plan {
  reminder: { time: string; days: number[]; text: string } | null
  updates: boolean
  /** The newer version that was already shown here, so it needs no notification. */
  seen: string
  /** Today, once there was enough study to need no reminder. */
  studied: string
}

interface Notifier {
  set(plan: Plan): Promise<{ problem?: 'refused' } | null>
  /** Shows the reminder right away. False when it can't be shown. */
  example(): Promise<boolean>
  /** The notification that was clicked last, once. */
  clicked(): Promise<'reminder' | 'update' | null>
  onClick(listener: () => void): void
  /** Only phones have to be asked. */
  allowed?(): Promise<boolean>
  allow?(): Promise<boolean>
  openSettings?(): Promise<void>
}

interface NotificationsPlugin {
  set(plan: Plan): Promise<void>
  example(): Promise<{ shown: boolean }>
  clicked(): Promise<{ kind?: 'reminder' | 'update' }>
  allowed(): Promise<{ allowed: boolean }>
  allow(): Promise<{ allowed: boolean }>
  openSettings(): Promise<void>
  addListener(name: 'click', listener: () => void): Promise<unknown>
}

function findNotifier(): Notifier | null {
  if (isNative) {
    const plugin = registerPlugin<NotificationsPlugin>('Notifications')
    return {
      async set(plan) {
        await plugin.set(plan)
        return null
      },
      example: async () => (await plugin.example()).shown,
      clicked: async () => (await plugin.clicked()).kind ?? null,
      onClick: (listener) => void plugin.addListener('click', listener),
      allowed: async () => (await plugin.allowed()).allowed,
      allow: async () => (await plugin.allow()).allowed,
      openSettings: () => plugin.openSettings(),
    }
  }
  return (window as { dogearNotifications?: Notifier }).dogearNotifications ?? null
}

/** Null in a browser, which can't show anything once the page is closed. */
export const notifier = findNotifier()

async function followClick() {
  if ((await notifier?.clicked()) !== 'update') return
  go('settings')
  // The app found the version by itself, and the page may not know about it yet.
  await checkForUpdates()
}

/** Keeps the app up to date about what to show, and goes where a notification leads. */
export function useNotifications() {
  const settings = useSettings()
  const { offer } = useUpdates()
  const { reminder, reminderTime, reminderDays, reminderText, lang } = settings
  const studied = useLiveQuery(async () => {
    if (!notifier || !reminder) return ''
    const today = localDate()
    const active = await db.activity.filter((a) => a.date === today && isActive(a)).first()
    return active ? today : ''
  }, [reminder])

  const plan: Plan = {
    reminder:
      lang && reminder
        ? {
            time: reminderTime,
            days: reminderDays,
            text: reminderText.trim() || `Time for some ${language(lang).name}`,
          }
        : null,
    updates: settings.notifyUpdates,
    seen: offer?.version ?? settings.skippedVersion,
    studied: studied ?? '',
  }
  // Until it is known whether there was study today, the app keeps to what it had.
  const wanted = studied === undefined ? '' : JSON.stringify(plan)
  useEffect(() => {
    if (!wanted) return
    notifier
      ?.set(JSON.parse(wanted))
      .then((answer) => {
        if (answer?.problem) throw new Error("Windows didn't accept the notification times.")
      })
      .catch(toastError)
  }, [wanted])

  useEffect(() => {
    // Being offline is fine. Settings has a button to try again.
    const follow = () => void followClick().catch(() => {})
    notifier?.onClick(follow)
    follow()
  }, [])
}
