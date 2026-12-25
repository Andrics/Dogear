import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { db, type Lesson } from '../db'
import { megabytes } from '../dictionaries'
import { useSettings } from '../store'
import { settleVideo, setVideoSync, useSyncStatus, useVideoStatus } from '../sync'
import { wantsVideo } from '../sync/videos'
import { openVideo } from '../videos'
import { toastError } from './Toast'

/** Whether a lesson's video is in Dropbox, for a lesson that has none on this device. */
export function useStoredVideo(lessonId: string) {
  return useVideoStatus().stored?.get(lessonId.toLowerCase())
}

async function choose(lesson: Lesson, on: boolean) {
  if (on) {
    // The browser may want permission to read the file, which only a click can ask for.
    const video = await db.videos.get(lesson.id)
    const opened = video && (await openVideo(video))
    if (typeof opened === 'object') opened.release()
  }
  await setVideoSync(lesson.id, on)
}

/** The switch for one lesson's video, which wins over the one in Settings. */
export function VideoSyncSwitch({ lesson, filmed }: { lesson: Lesson; filmed: boolean }) {
  const { syncVideos } = useSettings()
  const { connected } = useSyncStatus()
  const stored = useStoredVideo(lesson.id)
  /** Shown until the choice is stored. */
  const [chosen, setChosen] = useState<boolean | null>(null)
  const clash = useLiveQuery(async () => (await db.videos.get(lesson.id))?.clash, [lesson.id])
  if (!connected || !(filmed || stored)) return null
  const own = lesson.videoSync?.on ?? null
  return (
    <div className="video-sync">
      {clash && wantsVideo(lesson, syncVideos) && (
        <>
          <p>Another device has a different video for this lesson. Which one should all have?</p>
          <button type="button" onClick={() => settleVideo(lesson.id, 'mine').catch(toastError)}>
            The one on this device
          </button>
          <button type="button" onClick={() => settleVideo(lesson.id, 'theirs').catch(toastError)}>
            The one from the other device
          </button>
        </>
      )}
      <label className="setting">
        <span>Sync this video{stored && ` (${megabytes(stored.size)})`}</span>
        <input
          type="checkbox"
          checked={chosen ?? wantsVideo(lesson, syncVideos)}
          onChange={(e) => {
            setChosen(e.target.checked)
            choose(lesson, e.target.checked)
              .catch(toastError)
              .finally(() => setChosen(null))
          }}
        />
      </label>
      <small>
        {own === null
          ? `${syncVideos ? 'On' : 'Off'}, because syncing all videos is ${syncVideos ? 'on' : 'off'} in Settings. Changing it here ignores that setting for this video.`
          : own
            ? 'This ignores the setting for all videos, so this video always syncs, on all your devices.'
            : 'This ignores the setting for all videos, so this video never syncs. It leaves your Dropbox, but stays on devices that have it.'}
      </small>
      {own !== null && (
        <button
          type="button"
          className="link"
          onClick={() => setVideoSync(lesson.id, null).catch(toastError)}
        >
          Use the setting for all videos
        </button>
      )}
    </div>
  )
}

/** What is happening to a lesson's video, in a few words. */
export function useVideoFact(lessonId: string, filmed: boolean): string {
  const { transfer, problems } = useVideoStatus()
  const stored = useStoredVideo(lessonId)
  if (transfer?.lessonId === lessonId) {
    const share = Math.floor((transfer.done / transfer.size) * 100)
    return `, ${transfer.way} video, ${share}%`
  }
  if (problems.has(lessonId)) return `${filmed ? ', with video' : ''}, video not synced`
  if (filmed) return ', with video'
  return stored ? ', video in your Dropbox' : ''
}

/** Everything about videos in the sync settings that isn't a switch. */
export function VideoSyncProgress() {
  const { transfer, problems } = useVideoStatus()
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
            {titles?.get(transfer.lessonId) ?? 'a video'}: {megabytes(transfer.done)} of{' '}
            {megabytes(transfer.size)}
          </span>
          <progress aria-label="Syncing a video" max={transfer.size} value={transfer.done} />
          <span className="hint">
            Keep Dogear open. If it's interrupted, it goes on from there next time.
          </span>
        </div>
      )}
      {problems.size > 0 && (
        <ul className="video-problems">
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
