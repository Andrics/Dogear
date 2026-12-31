// Finds the moment in a lesson's own audio or video where a saved sentence is spoken.
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { db } from './db'
import { spokenAt } from './lib/cues'
import { openVideo } from './videos'

export interface Clip {
  src: string
  /** Of the lesson it's from. */
  title: string
  filmed: boolean
  start: number
  end: number
}

/** Null when no lesson on this device has the sentence with sound that can be played. */
async function openClip(
  lang: string,
  sentence: string,
): Promise<{ clip: Clip; release: () => void } | null> {
  const recorded = new Set(await db.recordings.toCollection().primaryKeys())
  const videos = new Map((await db.videos.toArray()).map((v) => [v.lessonId, v]))
  const lessons = await db.lessons.bulkGet([...new Set([...recorded, ...videos.keys()])])
  for (const lesson of lessons) {
    if (lesson?.lang !== lang) continue
    const cue = spokenAt(lesson, sentence)
    if (!cue) continue
    const { id, title } = lesson
    const video = videos.get(id)
    if (video && !video.outdated) {
      const opened = await openVideo(video, false)
      if (typeof opened === 'object') {
        const { src, release } = opened
        return { clip: { ...cue, src, title, filmed: true }, release }
      }
    }
    const recording = recorded.has(id) ? await db.recordings.get(id) : undefined
    if (recording && !recording.outdated) {
      const src = URL.createObjectURL(recording.blob)
      const release = () => URL.revokeObjectURL(src)
      return { clip: { ...cue, src, title, filmed: false }, release }
    }
  }
  return null
}

/** Undefined while looking. */
export function useClip(lang: string, sentence: string): Clip | null | undefined {
  const [found, setFound] = useState<{ sentence: string; clip: Clip | null }>()
  // A video may still be coming in from another device.
  const media = useLiveQuery(async () => {
    const recordings = await db.recordings.toCollection().primaryKeys()
    const videos = await db.videos.toCollection().primaryKeys()
    return [...recordings, '', ...videos].join('|')
  }, [])
  useEffect(() => {
    if (media === undefined) return
    let wanted = true
    let release = () => {}
    openClip(lang, sentence)
      // The voice of the device can still read it.
      .catch(() => null)
      .then((opened) => {
        if (!wanted) return opened?.release()
        release = opened?.release ?? release
        setFound({ sentence, clip: opened?.clip ?? null })
      })
    return () => {
      wanted = false
      release()
    }
  }, [lang, sentence, media])
  return found?.sentence === sentence ? found.clip : undefined
}
