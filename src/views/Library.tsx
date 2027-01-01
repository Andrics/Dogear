import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Icon } from '../components/Icon'
import { LevelFlair } from '../components/LevelFlair'
import { chooseAudio } from '../components/MediaField'
import { MediaSyncSwitch, useMediaFact } from '../components/MediaSync'
import { MissingNotice } from '../components/Missing'
import { SplitAgainNotice } from '../components/SplitAgain'
import { Thumbnail } from '../components/Thumbnail'
import { toast, toastError } from '../components/Toast'
import { UpdateNotice } from '../components/Update'
import { WordCounts } from '../components/WordCounts'
import { db, type Lesson } from '../db'
import { type LevelOf, useDifficulty } from '../difficulty'
import { BOOK_LANGUAGES } from '../lib/books'
import { DIFFICULTIES, type Difficulty } from '../lib/difficulty'
import { language } from '../lib/languages'
import { audioFileName, lessonPath, progressOf } from '../lib/lesson'
import type { Picture } from '../lib/pictures'
import { useShown } from '../look'
import { saveBlob } from '../platform'
import { go } from '../router'
import { useRecount } from '../splitter'
import {
  attachRecording,
  removeLessons,
  restoreLessons,
  useSettings,
  useVocabulary,
  type Vocabulary,
} from '../store'
import { attachVideo, chooseVideo } from '../videos'

export function Library() {
  const { lang } = useSettings()
  const shown = useShown(lang)
  const vocabulary = useVocabulary()
  const lessons = useLiveQuery(() => db.lessons.where('lang').equals(lang).toArray(), [lang])
  useRecount(lessons)
  const levelOf = useDifficulty(lessons)
  const [wanted, setWanted] = useState<Difficulty | 0>(0)
  const recorded = useLiveQuery(
    async () => new Set(await db.recordings.toCollection().primaryKeys()),
  )
  const filmed = useLiveQuery(async () => new Set(await db.videos.toCollection().primaryKeys()))
  const pictures = useLiveQuery(
    async () => new Map((await db.pictures.toArray()).map((p) => [p.lessonId, p])),
  )
  if (!lessons) return null

  const open = (lesson: Lesson) =>
    `#/${lessonPath(lesson, {
      filmed: filmed?.has(lesson.id) ?? false,
      recorded: recorded?.has(lesson.id) ?? false,
    })}`
  const started = lessons
    .filter((l) => l.furthest > 0 && !l.finishedAt)
    .sort((a, b) => b.openedAt - a.openedAt)[0]

  const levels = new Set(lessons.map(levelOf))
  const offered = DIFFICULTIES.filter(({ level }) => levels.has(level))
  // The chosen level can be gone, after another language or a deleted lesson.
  const only = offered.length > 1 && levels.has(wanted as Difficulty) ? wanted : 0

  // Courses and single lessons share one list, most recently added first.
  const groups = new Map<string, Lesson[]>()
  for (const lesson of lessons) {
    if (only && levelOf(lesson) !== only) continue
    const key = lesson.course || lesson.id
    groups.set(key, [...(groups.get(key) ?? []), lesson])
  }
  const sorted = [...groups.values()]
    .map((group) => group.sort((a, b) => a.order - b.order))
    .sort((a, b) => (b[0]?.createdAt ?? 0) - (a[0]?.createdAt ?? 0))

  return (
    <main className="page">
      <header className="page-head">
        <h1>{language(lang).name} library</h1>
        <div className="panel-row">
          <a className="button" href="#/stories">
            <Icon name="library" />
            Easy stories
          </a>
          {BOOK_LANGUAGES.has(lang) && (
            <a className="button" href="#/books">
              <Icon name="play" />
              Audiobooks
            </a>
          )}
          <a className="button" href="#/subtitles">
            <Icon name="captions" />
            Make subtitles
          </a>
          <a className="button primary" href="#/import">
            <Icon name="plus" />
            Add something
          </a>
        </div>
      </header>

      <UpdateNotice />
      <MissingNotice key={lang} />
      {lang === 'ja' && <SplitAgainNotice />}

      {started && (
        <a className="continue" href={open(started)}>
          <span>
            {filmed?.has(started.id) ? 'Continue watching' : 'Continue reading'}
            <strong lang={lang}>{shown(started.title)}</strong>
          </span>
          <Icon name="next" />
        </a>
      )}

      {lessons.length === 0 && (
        <div className="empty">
          <h2>Nothing here yet</h2>
          <p>
            Paste an article, or open an e-book, a video, a text file or subtitles from a show.
            Anything in {language(lang).name} works. Or start with{' '}
            <a href="#/stories">an easy story</a>.
          </p>
        </div>
      )}

      {offered.length > 1 && (
        <label className="level-choice">
          Difficulty
          <select
            value={only}
            onChange={(e) => setWanted(Number(e.target.value) as Difficulty | 0)}
          >
            <option value={0}>Any</option>
            {offered.map(({ level, name }) => (
              <option key={level} value={level}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}

      {sorted.map((group) => {
        const course = group[0]?.course
        const rows = group.map((lesson) => (
          <LessonRow
            key={lesson.id}
            lesson={lesson}
            vocabulary={vocabulary}
            href={open(lesson)}
            recorded={recorded?.has(lesson.id) ?? false}
            filmed={filmed?.has(lesson.id) ?? false}
            picture={pictures?.get(lesson.id)}
            level={levelOf(lesson)}
          />
        ))
        if (!course) return <ul key={group[0]?.id}>{rows}</ul>
        return (
          <details key={course} className="course" open={group.length < 12}>
            <summary>
              <h2>{course}</h2>
              <span className="hint">
                {group.length} {group.length === 1 ? 'lesson' : 'lessons'}
              </span>
              {group.length > 1 && (
                <button
                  type="button"
                  className="quiet"
                  onClick={(e) => {
                    e.preventDefault()
                    remove(group).catch(toastError)
                  }}
                >
                  Delete all
                </button>
              )}
            </summary>
            <ul>{rows}</ul>
          </details>
        )
      })}
    </main>
  )
}

async function remove(lessons: Lesson[]) {
  const ids = lessons.map((l) => l.id)
  const recordings = await db.recordings.where('lessonId').anyOf(ids).toArray()
  const videos = await db.videos.where('lessonId').anyOf(ids).toArray()
  const pictures = await db.pictures.where('lessonId').anyOf(ids).toArray()
  await removeLessons(ids)
  toast(lessons.length === 1 ? 'Lesson deleted' : `${lessons.length} lessons deleted`, {
    label: 'Undo',
    run: () => restoreLessons(lessons, recordings, videos, pictures).catch(toastError),
  })
}

async function saveAudio(lesson: Lesson) {
  const recording = await db.recordings.get(lesson.id)
  if (!recording) return
  if (await saveBlob(audioFileName(lesson.title, recording), recording.blob)) toast('Audio saved')
}

function LessonRow(props: {
  lesson: Lesson
  vocabulary: Vocabulary
  href: string
  recorded: boolean
  filmed: boolean
  picture: Picture | undefined
  level: ReturnType<LevelOf>
}) {
  const { lesson, vocabulary, level } = props
  const title = useShown(lesson.lang)(lesson.title)
  const video = useMediaFact('video', lesson.id, props.filmed)
  const audio = useMediaFact('audio', lesson.id, props.recorded)

  return (
    <li className="lesson">
      <Thumbnail title={title} lang={lesson.lang} picture={props.picture} />
      <a href={props.href} lang={lesson.lang}>
        {title}
      </a>
      <span className="lesson-facts">
        {typeof level === 'number' && <LevelFlair level={level} />}
        <span>
          {progressOf(lesson) ?? `${lesson.words.toLocaleString()} words`}
          {video || audio}
        </span>
      </span>
      <WordCounts lesson={lesson} vocabulary={vocabulary} />
      <details className="menu">
        <summary className="round quiet" aria-label={`Options for ${title}`}>
          <Icon name="more" />
        </summary>
        <div className="menu-items">
          <button type="button" onClick={() => go(`lesson/${lesson.id}`)}>
            Lesson info
          </button>
          <button type="button" onClick={() => go(`import/${lesson.id}`)}>
            Edit or replace text
          </button>
          <button type="button" onClick={() => go(`picture/${lesson.id}`)}>
            {props.picture?.image ? 'Change picture' : 'Add a picture'}
          </button>
          {props.recorded ? (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.closest('details')?.removeAttribute('open')
                  saveAudio(lesson).catch(toastError)
                }}
              >
                Save audio as a file
              </button>
              <button type="button" onClick={() => go(`import/${lesson.id}`)}>
                Replace audio
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() =>
                chooseAudio()
                  .then(async (recording) => {
                    if (!recording) return
                    await attachRecording(lesson.id, recording)
                    toast('Audio added')
                  })
                  .catch(toastError)
              }
            >
              Add audio
            </button>
          )}
          {props.filmed ? (
            <button type="button" onClick={() => go(`import/${lesson.id}`)}>
              Replace video
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                chooseVideo()
                  .then(async (video) => {
                    if (!video) return
                    await attachVideo(lesson.id, video)
                    go(`watch/${lesson.id}`)
                  })
                  .catch(toastError)
              }
            >
              Add video
            </button>
          )}
          <button type="button" onClick={() => go(`subtitles/${lesson.id}`)}>
            {lesson.cues ? 'Edit subtitles' : 'Make subtitles'}
          </button>
          <button type="button" onClick={() => remove([lesson]).catch(toastError)}>
            Delete
          </button>
          <MediaSyncSwitch kind="audio" lesson={lesson} here={props.recorded} />
          <MediaSyncSwitch kind="video" lesson={lesson} here={props.filmed} />
        </div>
      </details>
    </li>
  )
}
