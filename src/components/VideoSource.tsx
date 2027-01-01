import { useCallback, useEffect, useRef, useState } from 'react'
import { db, type Video } from '../db'
import { megabytes } from '../dictionaries'
import { setMediaSync, useMediaStatus } from '../sync'
import { attachVideo, chooseVideo, type OpenedVideo, openVideo } from '../videos'
import { toastError } from './Toast'

/** Opens the video that belongs to a lesson. */
export function useOpened(lessonId: string) {
  const [opened, setOpened] = useState<OpenedVideo | null>(null)
  const release = useRef(() => {})

  const open = useCallback(async () => {
    const video = await db.videos.get(lessonId)
    const next = video ? await openVideo(video) : 'gone'
    release.current()
    release.current = typeof next === 'object' ? next.release : () => {}
    setOpened(next)
  }, [lessonId])

  useEffect(() => {
    let left = false
    open()
      .then(() => left && release.current())
      .catch(toastError)
    return () => {
      left = true
      release.current()
    }
  }, [open])

  return { opened, open }
}

/** Shown in the place of a video that can't be played yet, with what to do about it. */
export function Missing(props: {
  lessonId: string
  video: Video | null
  reason: 'ask' | 'gone' | 'problem'
  /** Tries again, with permission or with another file. */
  onOpen: () => void
}) {
  const { lessonId, video, reason, onOpen } = props
  const { stored, transfer, problems } = useMediaStatus('video')
  const elsewhere = video ? undefined : stored?.get(lessonId.toLowerCase())
  const choose = async () => {
    const chosen = await chooseVideo()
    if (!chosen) return
    await attachVideo(lessonId, chosen)
    onOpen()
  }
  if (transfer?.lessonId === lessonId && transfer.way === 'fetching') {
    return (
      <div className="missing">
        <p>
          This lesson's video is coming from your Dropbox: {megabytes(transfer.done)} of{' '}
          {megabytes(transfer.size)}
        </p>
        <progress aria-label="Fetching the video" max={transfer.size} value={transfer.done} />
      </div>
    )
  }
  return (
    <div className="missing">
      {elsewhere && (
        <>
          <p>{problems.get(lessonId) ?? "This lesson's video is in your Dropbox."}</p>
          <button
            type="button"
            className="primary"
            onClick={() => setMediaSync('video', lessonId, true).catch(toastError)}
          >
            Get it ({megabytes(elsewhere.size)})
          </button>
        </>
      )}
      {reason === 'ask' ? (
        <>
          <p>Your browser asks before Dogear can open {video?.name} again.</p>
          <button type="button" className="primary" onClick={onOpen}>
            Open the video
          </button>
        </>
      ) : (
        <>
          <p>
            {reason === 'problem'
              ? "Dogear can't play this video here. MP4 files with H.264 video and AAC sound work almost everywhere."
              : video
                ? `Choose ${video.name} again. It may have been moved, or this browser can't remember it.`
                : "This lesson's video isn't on this device."}
          </p>
          <button type="button" className="primary" onClick={() => choose().catch(toastError)}>
            Choose the video
          </button>
        </>
      )}
    </div>
  )
}
