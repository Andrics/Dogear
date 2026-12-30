import { useLiveQuery } from 'dexie-react-hooks'
import { Icon } from '../components/Icon'
import { chooseAudio } from '../components/MediaField'
import { Thumbnail } from '../components/Thumbnail'
import { toast, toastError } from '../components/Toast'
import { UpdateNotice } from '../components/Update'
import { useVideoFact, VideoSyncSwitch } from '../components/VideoSync'
import { db, type Lesson } from '../db'
import { language } from '../lib/languages'
import type { Picture } from '../lib/pictures'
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
  const vocabulary = useVocabulary()
  const lessons = useLiveQuery(() => db.lessons.where('lang').equals(lang).toArray(), [lang])
  useRecount(lessons)
  const recorded = useLiveQuery(
    async () => new Set(await db.recordings.toCollection().primaryKeys()),
  )
  const filmed = useLiveQuery(async () => new Set(await db.videos.toCollection().primaryKeys()))
  const pictures = useLiveQuery(
    async () => new Map((await db.pictures.toArray()).map((p) => [p.lessonId, p])),
  )
  if (!lessons) return null

  // Without text there is nothing to read, so its video may still have to come from elsewhere.
  const open = (lesson: Lesson) =>
    `#/${filmed?.has(lesson.id) || !lesson.text ? 'watch' : 'read'}/${lesson.id}`
  const started = lessons
    .filter((l) => l.furthest > 0 && !l.finishedAt)
    .sort((a, b) => b.openedAt - a.openedAt)[0]

  // Courses and single lessons share one list, most recently added first.
  const groups = new Map<string, Lesson[]>()
  for (const lesson of lessons) {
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

      {started && (
        <a className="continue" href={open(started)}>
          <span>
            {filmed?.has(started.id) ? 'Continue watching' : 'Continue reading'}
            <strong lang={lang}>{started.title}</strong>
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

function LessonRow(props: {
  lesson: Lesson
  vocabulary: Vocabulary
  href: string
  recorded: boolean
  filmed: boolean
  picture: Picture | undefined
}) {
  const { lesson, vocabulary } = props
  const video = useVideoFact(lesson.id, props.filmed)
  const unknown = lesson.vocab.filter((w) => !vocabulary.words.has(w)).length
  const learning = lesson.vocab.filter((w) => {
    const status = vocabulary.words.get(w)?.status ?? 0
    return status >= 1 && status <= 4
  }).length
  const total = lesson.vocab.length || 1
  const share = Math.round((unknown / total) * 100)
  const read = lesson.finishedAt
    ? 'Finished'
    : lesson.furthest > 0
      ? `${Math.round((lesson.furthest / Math.max(1, lesson.sentences)) * 100)}% read`
      : `${lesson.words.toLocaleString()} words`

  return (
    <li className="lesson">
      <Thumbnail title={lesson.title} lang={lesson.lang} picture={props.picture} />
      <a href={props.href} lang={lesson.lang}>
        {lesson.title}
      </a>
      <span className="lesson-facts">
        {read}
        {video || (props.recorded && ', with audio')}
      </span>
      <span
        className="mix"
        role="img"
        aria-label={`${share}% new words, ${Math.round((learning / total) * 100)}% learning`}
      >
        <i className="mix-new" style={{ flexGrow: unknown }} />
        <i className="mix-learning" style={{ flexGrow: learning }} />
        <i className="mix-known" style={{ flexGrow: total - unknown - learning }} />
      </span>
      <span className="lesson-new">{unknown === 0 ? 'No new words' : `${unknown} new words`}</span>
      <details className="menu">
        <summary className="round quiet" aria-label={`Options for ${lesson.title}`}>
          <Icon name="more" />
        </summary>
        <div className="menu-items">
          <button type="button" onClick={() => go(`import/${lesson.id}`)}>
            Edit or replace text
          </button>
          <button type="button" onClick={() => go(`picture/${lesson.id}`)}>
            {props.picture?.image ? 'Change picture' : 'Add a picture'}
          </button>
          {props.recorded ? (
            <button type="button" onClick={() => go(`import/${lesson.id}`)}>
              Replace audio
            </button>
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
          <VideoSyncSwitch lesson={lesson} filmed={props.filmed} />
        </div>
      </details>
    </li>
  )
}
