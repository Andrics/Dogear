import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Icon } from '../components/Icon'
import { AudioField, VideoField, withoutType } from '../components/MediaField'
import { toast, toastError } from '../components/Toast'
import { db, type Lesson } from '../db'
import { type ImportedFile, importFile } from '../lib/importers'
import { language } from '../lib/languages'
import { buildLesson } from '../lib/lesson'
import { cleanText } from '../lib/text'
import { accept } from '../platform'
import { go, useRoute } from '../router'
import { addLessons, useSettings } from '../store'
import { attachVideo, type ChosenVideo, droppedVideo, isVideo } from '../videos'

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
  const [recording, setRecording] = useState<File | null>(null)
  const [video, setVideo] = useState<ChosenVideo | null>(null)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const book = file && file.lessons.length > 1 ? file : null
  const cues = file?.lessons[0]?.cues
  const canMake = !lesson && !book && !cues && !!(recording || video)
  /** A recording alone has nothing to read yet. */
  const onlyMake = canMake && !video && !text.trim()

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

  const save = async (makeSubtitles = onlyMake) => {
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
        await addLessons([changed], recording ?? undefined)
        go('library')
        return
      }
      const name = title.trim() || (video || !text.trim() ? withoutType(video ?? recording) : '')
      const created = buildLesson({ title: name, text, ...(cues && { cues }) }, lang)
      await addLessons([created], recording ?? undefined)
      if (video) await attachVideo(created.id, video)
      go(`${makeSubtitles ? 'subtitles' : video ? 'watch' : 'read'}/${created.id}`)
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
            <AudioField label="Audio, if you have it" chosen={recording} onChange={setRecording} />
            {!lesson && (
              <VideoField label="Video, if you have it" chosen={video} onChange={setVideo} />
            )}
            {canMake && (
              <p className="hint">
                No subtitles for it? Paste the text above if you have it, and make them by tapping
                as each line starts.
              </p>
            )}
          </>
        )}

        {lesson && cleanText(text) !== lesson.text && (
          <p className="hint">
            Changing the text starts this lesson from its first page. Your words are kept.
          </p>
        )}
        <div className="panel-row">
          {!onlyMake && (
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
          )}
          {canMake && (
            <button
              type="button"
              className={onlyMake ? 'primary' : undefined}
              disabled={busy}
              onClick={() => void save(true)}
            >
              <Icon name="captions" />
              Add and make subtitles
            </button>
          )}
          <a className="button quiet" href="#/library">
            Cancel
          </a>
        </div>
      </form>
    </main>
  )
}
