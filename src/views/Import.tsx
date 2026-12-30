import { useLiveQuery } from 'dexie-react-hooks'
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Icon } from '../components/Icon'
import { AudioField, VideoField, withoutType } from '../components/MediaField'
import { toast, toastError } from '../components/Toast'
import { db, type Lesson } from '../db'
import { isEdited } from '../lib/edition'
import { type ImportedFile, importFile } from '../lib/importers'
import { language } from '../lib/languages'
import { buildLesson } from '../lib/lesson'
import { cleanText } from '../lib/text'
import { accept } from '../platform'
import { go, useRoute } from '../router'
import { addLessons, useSettings } from '../store'
import { swap } from '../swap'
import { attachVideo, type ChosenVideo, droppedVideo, isVideo } from '../videos'
import { canDownload } from '../youtube/download'

/** Adds lessons, or edits one when the address names it. */
export function Import() {
  const [, id = ''] = useRoute()
  const lesson = useLiveQuery(async () => (id ? ((await db.lessons.get(id)) ?? null) : null), [id])
  if (lesson === undefined) return null
  return <ImportForm key={id} lesson={lesson} />
}

/** What becomes of the subtitle timing when a lesson gets this text. */
function timingFor(lesson: Lesson | null, source: string, timed: boolean) {
  const text = cleanText(source)
  const changed = !!lesson && text !== lesson.text
  const edited = !!lesson && isEdited(lesson, { text, lang: lesson.lang })
  const sameLines = !!lesson && text.split('\n').length === lesson.text.split('\n').length
  const carried = sameLines && !timed ? lesson.cues : undefined
  return { changed, edited, carried, fits: edited, lost: !!lesson?.cues && !timed && !carried }
}

/** How long a chosen file plays, in seconds. Null until that is known, or when it can't be. */
function useLength(recording: File | null, video: ChosenVideo | null): number | null {
  const [length, setLength] = useState<number | null>(null)
  useEffect(() => {
    let left = false
    setLength(null)
    const find = async () => {
      const file = recording ?? video?.file ?? (await video?.handle?.getFile())
      if (!file || left) return
      const src = URL.createObjectURL(file)
      const player = document.createElement('video')
      player.preload = 'metadata'
      player.onloadedmetadata = () => {
        if (!left && Number.isFinite(player.duration)) setLength(player.duration)
        URL.revokeObjectURL(src)
      }
      player.onerror = () => URL.revokeObjectURL(src)
      player.src = src
    }
    // Only for a hint, so a file that can't be read here just gets none.
    find().catch(() => {})
    return () => {
      left = true
    }
  }, [recording, video])
  return length
}

function ImportForm({ lesson }: { lesson: Lesson | null }) {
  const { lang } = useSettings()
  const { name } = language(lang)
  /** The lesson as it was opened. Another device may change it in the meantime. */
  const [seen] = useState(lesson)
  const [title, setTitle] = useState(lesson?.title ?? '')
  const [text, setText] = useState(lesson?.text ?? '')
  const [file, setFile] = useState<ImportedFile | null>(null)
  const [recording, setRecording] = useState<File | null>(null)
  const [video, setVideo] = useState<ChosenVideo | null>(null)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const book = file && file.lessons.length > 1 ? file : null
  const cues = file?.lessons[0]?.cues
  const media = useLiveQuery(
    async () =>
      seen && {
        audio: (await db.recordings.get(seen.id))?.name,
        video: (await db.videos.get(seen.id))?.name,
      },
    [seen],
  )
  const typed = useDeferredValue(text)
  const timing = useMemo(() => timingFor(seen, typed, !!cues), [seen, typed, cues])
  const [keepTiming, setKeepTiming] = useState<boolean | null>(null)
  const chosenFile = recording ?? video
  const lengthened = useLength(recording, video)
  const lastLine = Math.max(0, ...(seen?.cues?.map((c) => c.end) ?? []))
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
      if (seen && imported.lessons.length > 1) {
        throw new Error(
          'This file has several chapters, and a lesson holds only one. Add it as a new book instead.',
        )
      }
      setFile(imported)
      if (seen) {
        setText(imported.lessons[0]?.text ?? '')
        return
      }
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
      if (seen) {
        const { carried, fits } = timingFor(seen, text, !!cues)
        const newText = cleanText(text) !== seen.text
        const timed = cues ?? ((keepTiming ?? fits) ? carried : undefined)
        const retimed = !!cues || (!!seen.cues && !timed)
        const change = {
          ...(title.trim() !== seen.title && { title: title.trim() }),
          ...((newText || retimed) && { text, ...(timed && { cues: timed }) }),
          ...(recording && { recording }),
          ...(video && { video }),
        }
        if (Object.keys(change).length > 0) await swap(seen, change)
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
      {!lesson && (
        <nav className="other-ways" aria-label="Other ways to add something">
          <a href="#/subtitles">
            <Icon name="captions" />
            <span>
              <strong>Make subtitles</strong>
              <span className="hint">For audio or a video that has none</span>
            </span>
          </a>
          {canDownload && (
            <a href="#/youtube">
              <Icon name="download" />
              <span>
                <strong>Download from YouTube</strong>
                <span className="hint">A video or its sound, with its subtitles as the text</span>
              </span>
            </a>
          )}
        </nav>
      )}
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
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
          <strong>{seen ? 'Replace the text with a file' : 'Open a file'}</strong>
          <span className="hint">
            {seen
              ? 'Subtitles (SRT, VTT), text or a saved web page'
              : 'E-book (EPUB), subtitles (SRT, VTT), text or a saved web page'}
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
            <AudioField
              label={media?.audio ? 'Audio' : 'Audio, if you have it'}
              chosen={recording}
              current={media?.audio}
              onChange={setRecording}
            />
            <VideoField
              label={media?.video ? 'Video' : 'Video, if you have it'}
              chosen={video}
              current={media?.video}
              onChange={setVideo}
            />
            {timing.carried && (timing.changed || chosenFile) && (
              <label className="setting">
                <span>
                  Keep the subtitle timing
                  <small>
                    {chosenFile && lengthened !== null && lengthened + 1 < lastLine
                      ? `${chosenFile.name} ends before the last line does, so the timing doesn't fit all of it.`
                      : 'Leave this on if every line is still spoken at the same moment. You can correct it under Edit subtitles.'}
                  </small>
                </span>
                <input
                  type="checkbox"
                  checked={keepTiming ?? timing.fits}
                  onChange={(e) => setKeepTiming(e.target.checked)}
                />
              </label>
            )}
            {canMake && (
              <p className="hint">
                No subtitles for it? Paste the text above if you have it, and make them by tapping
                as each line starts.
              </p>
            )}
          </>
        )}

        {timing.changed && (
          <p className="hint">
            {timing.edited
              ? 'You stay at the same place, and bookmarks stay with their sentences.'
              : 'This is a different text, so it starts from its first page, and bookmarks in the old one go away.'}{' '}
            {timing.lost && 'The subtitle timing goes away too, because the lines are different. '}
            Your words and saved sentences are kept.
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
