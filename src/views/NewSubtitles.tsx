import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { AudioField, VideoField, withoutType } from '../components/MediaField'
import { toastError } from '../components/Toast'
import { db } from '../db'
import { language } from '../lib/languages'
import { buildLesson } from '../lib/lesson'
import { canListen } from '../listening/native'
import { go } from '../router'
import { addLessons, useSettings } from '../store'
import { attachVideo, type ChosenVideo } from '../videos'

/** Where making subtitles starts: with a new recording or video, or with a lesson. */
export function NewSubtitles() {
  const { lang } = useSettings()
  const { name } = language(lang)
  const [recording, setRecording] = useState<File | null>(null)
  const [video, setVideo] = useState<ChosenVideo | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const lessons = useLiveQuery(async () => {
    const ids = await Promise.all([
      db.recordings.toCollection().primaryKeys(),
      db.videos.toCollection().primaryKeys(),
    ])
    const found = await db.lessons.bulkGet([...new Set(ids.flat())])
    return found
      .filter((lesson) => lesson?.lang === lang)
      .flatMap((lesson) => lesson ?? [])
      .sort((a, b) => b.createdAt - a.createdAt)
  }, [lang])

  const start = async () => {
    setBusy(true)
    try {
      const lesson = buildLesson({ title: withoutType(video ?? recording), text }, lang)
      await addLessons([lesson], recording ?? undefined)
      if (video) await attachVideo(lesson.id, video)
      go(`subtitles/${lesson.id}`)
    } catch (error) {
      toastError(error)
      setBusy(false)
    }
  }

  return (
    <main className="page narrow">
      <h1>Make subtitles</h1>
      <p>
        Choose audio or a video in {name}. Play it, and tap as each line starts. The text then
        follows along, and you can save the subtitles as a file.
      </p>
      <p className="hint">
        {canListen
          ? 'Dogear can also listen and do it for you. You can choose that on the next page.'
          : 'In the Windows and Android apps, Dogear can also listen and do it for you.'}
      </p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void start()
        }}
      >
        {/* One or the other, since the lines can only follow one of them. */}
        <AudioField
          label="Audio"
          chosen={recording}
          onChange={(chosen) => {
            setRecording(chosen)
            if (chosen) setVideo(null)
          }}
        />
        <VideoField
          label="Or a video"
          chosen={video}
          onChange={(chosen) => {
            setVideo(chosen)
            if (chosen) setRecording(null)
          }}
        />
        <label className="field">
          <span>What is said, if you have it</span>
          <textarea
            lang={lang}
            dir="auto"
            rows={6}
            value={text}
            placeholder="Paste the text, or leave this empty and type the lines as you listen"
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <div className="panel-row">
          <button type="submit" className="primary" disabled={busy || !(recording || video)}>
            Start
          </button>
          <a className="button quiet" href="#/library">
            Cancel
          </a>
        </div>
      </form>
      {!!lessons?.length && (
        <section className="with-media">
          <h2>Or use a lesson you have</h2>
          <ul>
            {lessons.map((lesson) => (
              <li key={lesson.id}>
                <a href={`#/subtitles/${lesson.id}`} lang={lang}>
                  {lesson.title}
                </a>
                <span className="hint">{lesson.cues ? 'Has subtitles' : 'No subtitles yet'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
