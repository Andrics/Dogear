import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Icon } from '../components/Icon'
import { toast, toastError } from '../components/Toast'
import { db, type Lesson } from '../db'
import { type ImportedFile, importFile } from '../lib/importers'
import { language } from '../lib/languages'
import { buildLesson } from '../lib/lesson'
import { cleanText } from '../lib/text'
import { accept } from '../platform'
import { go, useRoute } from '../router'
import { addLessons, useSettings } from '../store'
import { attachVideo, type ChosenVideo, chooseVideo, droppedVideo, isVideo } from '../videos'

/** Adds lessons, or edits one when the address names it. */
export function Import() {
  const [, id = ''] = useRoute()
  const lesson = useLiveQuery(async () => (id ? ((await db.lessons.get(id)) ?? null) : null), [id])
  if (lesson === undefined) return null
  return <ImportForm key={id} lesson={lesson} />
}

function ImportForm({ lesson }: { lesson: Lesson | null }) {
  const { lang } = useSettings()
  const { name } = language(lang)
  const [title, setTitle] = useState(lesson?.title ?? '')
  const [text, setText] = useState(lesson?.text ?? '')
  const [file, setFile] = useState<ImportedFile | null>(null)
  const [recording, setRecording] = useState<File>()
  const [video, setVideo] = useState<ChosenVideo | null>(null)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const book = file && file.lessons.length > 1 ? file : null

  const open = async (chosen: File | undefined) => {
    if (!chosen) return
    if (chosen.type.startsWith('audio/')) {
      setRecording(chosen)
      return
    }
    if (isVideo(chosen)) {
      setVideo({ file: chosen, name: chosen.name })
      return
    }
    try {
      const imported = importFile(chosen.name, new Uint8Array(await chosen.arrayBuffer()))
      setFile(imported)
      const only = imported.lessons.length === 1 ? imported.lessons[0] : undefined
      setTitle(only ? imported.course || only.title : (imported.course ?? ''))
      setText(only?.text ?? '')
    } catch (error) {
      toastError(error)
    }
  }

  const save = async () => {
    setBusy(true)
    // Lets the button show that it's working, since a long book takes a moment.
    await new Promise((resolve) => setTimeout(resolve, 20))
    try {
      if (book) {
        const course = title.trim() || book.course || 'Untitled'
        const now = Date.now()
        await addLessons(
          book.lessons.map((part, order) => buildLesson(part, lang, { course, order }, now)),
        )
        toast(`${book.lessons.length} lessons added`)
        go('library')
        return
      }
      if (lesson) {
        const same = cleanText(text) === lesson.text
        const changed = same
          ? { ...lesson, title: title.trim() || lesson.title, updatedAt: Date.now() }
          : buildLesson({ title, text }, lang, {
              id: lesson.id,
              course: lesson.course,
              order: lesson.order,
              createdAt: lesson.createdAt,
            })
        await addLessons([changed], recording)
        go('library')
        return
      }
      const cues = file?.lessons[0]?.cues
      const name = title.trim() || (video ? video.name.replace(/\.[^.]+$/, '') : '')
      const created = buildLesson({ title: name, text, ...(cues && { cues }) }, lang)
      await addLessons([created], recording)
      if (video) await attachVideo(created.id, video)
      go(`${video ? 'watch' : 'read'}/${created.id}`)
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="page narrow">
      <h1>{lesson ? 'Edit lesson' : `Add something in ${name}`}</h1>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        {!lesson && (
          <label
            className={`drop ${over ? 'over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(false)
              const file = e.dataTransfer.files[0]
              if (file && isVideo(file)) droppedVideo(e.dataTransfer).then(setVideo, toastError)
              else void open(file)
            }}
          >
            <strong>Open a file</strong>
            <span className="hint">
              E-book (EPUB), subtitles (SRT, VTT), text or a saved web page
            </span>
            <input
              type="file"
              className="sr-only"
              accept={accept(
                '.epub,.srt,.vtt,.txt,.md,.html,.htm,.xhtml,text/*,application/epub+zip,application/x-subrip',
              )}
              onChange={(e) => void open(e.target.files?.[0])}
            />
          </label>
        )}

        <label className="field">
          <span>{book ? 'Book title' : 'Title'}</span>
          <input
            value={title}
            placeholder="Taken from the first line if you leave it empty"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        {book ? (
          <section className="chapters">
            <h2>{book.lessons.length} chapters</h2>
            <ol>
              {book.lessons.map((part, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: chapters keep their order
                <li key={i} lang={lang}>
                  {part.title}
                </li>
              ))}
            </ol>
          </section>
        ) : (
          <>
            <label className="field">
              <span>Text</span>
              <textarea
                lang={lang}
                dir="auto"
                rows={12}
                value={text}
                placeholder={`Paste anything in ${name}`}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Audio, if you have it</span>
              <input
                type="file"
                accept="audio/*"
                onChange={(e) => setRecording(e.target.files?.[0])}
              />
            </label>
            {!lesson && (
              <div className="field">
                <span>Video, if you have it</span>
                <div className="panel-row">
                  <button
                    type="button"
                    onClick={() =>
                      chooseVideo().then((chosen) => chosen && setVideo(chosen), toastError)
                    }
                  >
                    <Icon name="video" />
                    {video ? 'Choose another' : 'Choose a video'}
                  </button>
                  {video && (
                    <>
                      <span className="file-name">{video.name}</span>
                      <button type="button" className="quiet" onClick={() => setVideo(null)}>
                        Remove
                      </button>
                    </>
                  )}
                </div>
                <span className="hint">
                  It plays from where it is, so it takes no extra space. Open its subtitles above,
                  or add them later.
                </span>
              </div>
            )}
          </>
        )}

        {lesson && cleanText(text) !== lesson.text && (
          <p className="hint">
            Changing the text starts this lesson from its first page. Your words are kept.
          </p>
        )}
        <div className="panel-row">
          <button
            type="submit"
            className="primary"
            disabled={busy || (!book && !text.trim() && !video)}
          >
            {busy
              ? 'Saving'
              : lesson
                ? 'Save'
                : book
                  ? 'Add book'
                  : video
                    ? 'Add and watch'
                    : 'Add and read'}
          </button>
          <a className="button quiet" href="#/library">
            Cancel
          </a>
        </div>
      </form>
    </main>
  )
}
