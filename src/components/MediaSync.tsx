import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { db, type Lesson } from '../db'
import { megabytes } from '../dictionaries'
import { useSettings } from '../store'
import { type MediaKind, setMediaSync, settleMedia, useMediaStatus, useSyncStatus } from '../sync'
import { openVideo } from '../videos'
import { toastError } from './Toast'

/** A lesson's audio or video in Dropbox, if it's there. */
export function useStored(kind: MediaKind, lessonId: string) {
  return useMediaStatus(kind).stored?.get(lessonId.toLowerCase())
}

async function choose(kind: MediaKind, lesson: Lesson, on: boolean) {
  if (kind === 'video' && on) {
    // The browser may want permission to read the file, which only a click can ask for.
    const video = await db.videos.get(lesson.id)
    const opened = video && (await openVideo(video))
    if (typeof opened === 'object') opened.release()
  }
  await setMediaSync(kind, lesson.id, on)
}

/** How each kind is written about. */
const WORDS = {
  audio: { one: 'audio', all: 'audio', other: 'different audio' },
  video: { one: 'video', all: 'videos', other: 'a different video' },
}

/** The switch for one lesson's audio or video, which wins over the one in Settings. */
export function MediaSyncSwitch(props: {
  kind: MediaKind
  lesson: Lesson
  /** Whether this device has it. */
  here: boolean
}) {
  const { kind, lesson, here } = props
  const { id } = lesson
  const settings = useSettings()
  const { connected } = useSyncStatus()
  const stored = useStored(kind, id)
  /** Shown until the choice is stored. */
  const [chosen, setChosen] = useState<boolean | null>(null)
  const known = useLiveQuery(async () => {
    if (kind === 'video')
      return { clash: (await db.videos.get(id))?.clash, own: null, spare: false }
    const recording = await db.recordings.get(id)
    const state = await db.audioStates.get(id)
    return {
      clash: state?.of === recording?.addedAt ? state?.clash : undefined,
      own: (await db.audioChoices.get(id))?.on ?? null,
      spare: !!recording?.voice,
    }
  }, [id, kind])
  // The recording of a story isn't sent, since every device can download it.
  if (!connected || !known || !(stored || (here && !known.spare))) return null
  const words = WORDS[kind]
  const all = kind === 'audio' ? settings.syncAudio : settings.syncVideos
  const own = kind === 'audio' ? known.own : (lesson.videoSync?.on ?? null)
  const settle = (which: 'mine' | 'theirs') => settleMedia(kind, id, which).catch(toastError)
  return (
    <div className="media-sync">
      {known.clash && (own ?? all) && (
        <>
          <p>Another device has {words.other} for this lesson. Which one should all have?</p>
          <button type="button" onClick={() => settle('mine')}>
            The one on this device
          </button>
          <button type="button" onClick={() => settle('theirs')}>
            The one from the other device
          </button>
        </>
      )}
      <label className="setting">
        <span>
          Sync this {words.one}
          {stored && ` (${megabytes(stored.size)})`}
        </span>
        <input
          type="checkbox"
          checked={chosen ?? own ?? all}
          onChange={(e) => {
            setChosen(e.target.checked)
            choose(kind, lesson, e.target.checked)
              .catch(toastError)
              .finally(() => setChosen(null))
          }}
        />
      </label>
      <small>
        {own === null
          ? `${all ? 'On' : 'Off'}, because syncing all ${words.all} is ${all ? 'on' : 'off'} in Settings. Changing it here ignores that setting for this ${words.one}.`
          : own
            ? `This ignores the setting for all ${words.all}, so this ${words.one} always syncs, on all your devices.`
            : `This ignores the setting for all ${words.all}, so this ${words.one} never syncs. It leaves your Dropbox, but stays on devices that have it.`}
      </small>
      {own !== null && (
        <button
          type="button"
          className="link"
          onClick={() => setMediaSync(kind, id, null).catch(toastError)}
        >
          Use the setting for all {words.all}
        </button>
      )}
    </div>
  )
}

/** What is happening to a lesson's audio or video, in a few words. */
export function useMediaFact(kind: MediaKind, lessonId: string, here: boolean): string {
  const { transfer, problems } = useMediaStatus(kind)
  const stored = useStored(kind, lessonId)
  if (transfer?.lessonId === lessonId) {
    const share = Math.floor((transfer.done / transfer.size) * 100)
    return `, ${transfer.way} ${kind}, ${share}%`
  }
  if (problems.has(lessonId)) return `${here ? `, with ${kind}` : ''}, ${kind} not synced`
  if (here) return `, with ${kind}`
  return stored ? `, ${kind} in your Dropbox` : ''
}

/** Everything about audio or videos in the sync settings that isn't a switch. */
export function MediaSyncProgress({ kind }: { kind: MediaKind }) {
  const { transfer, problems } = useMediaStatus(kind)
  const titles = useLiveQuery(async () => {
    const ids = [...problems.keys(), ...(transfer ? [transfer.lessonId] : [])]
    const lessons = await db.lessons.bulkGet(ids)
    return new Map(lessons.flatMap((l) => (l ? [[l.id, l.title] as const] : [])))
  }, [problems, transfer?.lessonId])
  return (
    <>
      {transfer && (
        <div className="download">
          <span className="hint">
            {transfer.way === 'sending' ? 'Sending' : 'Fetching'}{' '}
            {titles?.get(transfer.lessonId) ?? (kind === 'audio' ? 'audio' : 'a video')}:{' '}
            {megabytes(transfer.done)} of {megabytes(transfer.size)}
          </span>
          <progress
            aria-label={kind === 'audio' ? 'Syncing audio' : 'Syncing a video'}
            max={transfer.size}
            value={transfer.done}
          />
          <span className="hint">
            Keep Dogear open. If it's interrupted, it goes on from there next time.
          </span>
        </div>
      )}
      {problems.size > 0 && (
        <ul className="media-problems">
          {[...problems].map(([id, problem]) => (
            <li key={id}>
              <strong>{titles?.get(id)}</strong> {problem}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** For a lesson without audio here, when another device has sent some. */
export function AudioElsewhere({ lessonId }: { lessonId: string }) {
  const { transfer, problems } = useMediaStatus('audio')
  const stored = useStored('audio', lessonId)
  if (!stored) return null
  const coming = transfer?.lessonId === lessonId && transfer.way === 'fetching' ? transfer : null
  return (
    <aside className="elsewhere">
      {coming ? (
        <>
          <p>
            This lesson's audio is coming from your Dropbox: {megabytes(coming.done)} of{' '}
            {megabytes(coming.size)}
          </p>
          <progress aria-label="Fetching the audio" max={coming.size} value={coming.done} />
        </>
      ) : (
        <>
          <p>{problems.get(lessonId) ?? "This lesson's audio is in your Dropbox."}</p>
          <button
            type="button"
            onClick={() => setMediaSync('audio', lessonId, true).catch(toastError)}
          >
            Get it ({megabytes(stored.size)})
          </button>
        </>
      )}
    </aside>
  )
}
