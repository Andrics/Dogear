import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { DownloadButton } from '../components/DictionaryDownload'
import { Icon } from '../components/Icon'
import { db } from '../db'
import { megabytes, PLACE, useDownload } from '../dictionaries'
import { language } from '../lib/languages'
import { LEVELS, type Level, type StoryOffer, storyLessonId } from '../lib/stories'
import { useSettings } from '../store'
import { allStories, downloadStories, getStories, sizeOf } from '../stories'

export function Stories() {
  const { lang } = useSettings()
  const { name } = language(lang)
  const [stories, setStories] = useState<StoryOffer[]>()
  const [problem, setProblem] = useState('')
  const [attempt, setAttempt] = useState(0)
  const here = useLiveQuery(
    async () => new Set(await db.lessons.where('lang').equals(lang).primaryKeys()),
    [lang],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: another attempt asks again
  useEffect(() => {
    const controller = new AbortController()
    setProblem('')
    getStories(lang, controller.signal).then(setStories, (error: Error) => {
      if (controller.signal.aborted) return
      setProblem(
        error instanceof TypeError ? "The stories can't be reached right now." : error.message,
      )
    })
    return () => controller.abort()
  }, [lang, attempt])

  const missing = stories?.filter((s) => here && !here.has(storyLessonId(lang, s.id))) ?? []
  return (
    <main className="page">
      <header className="page-head">
        <h1>Easy {name} stories</h1>
        <a className="button" href="#/library">
          <Icon name="back" />
          Library
        </a>
      </header>

      {problem ? (
        <div className="empty">
          <p>{problem}</p>
          <button type="button" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </button>
        </div>
      ) : !stories || !here ? (
        <p className="hint" role="status">
          <span className="spinner" aria-hidden="true" /> Finding stories
        </p>
      ) : stories.length === 0 ? (
        <div className="empty">
          <h2>No {name} stories yet</h2>
          <p>
            We haven't found free ones that may be shared. You can still add any {name} text of your
            own.
          </p>
          <a className="button primary" href="#/import">
            <Icon name="plus" />
            Add something
          </a>
        </div>
      ) : (
        <>
          <p>
            Children's stories, most of them from Africa, translated by volunteers. Each one becomes
            a lesson that stays on this device until you delete it.
          </p>
          {missing.length > 1 && (
            <div className="all-stories">
              <DownloadButton
                id={allStories(lang)}
                what={`all ${name} stories`}
                label={`Download all ${missing.length} (${megabytes(sizeOf(missing))})`}
                ready="The stories are in your library"
                start={() => downloadStories(allStories(lang), missing, lang)}
              />
            </div>
          )}
          {([1, 2, 3] as Level[]).map((level) => (
            <StoryLevel
              key={level}
              level={level}
              stories={stories.filter((s) => s.level === level)}
              lang={lang}
              here={here}
            />
          ))}
        </>
      )}
    </main>
  )
}

function StoryLevel(props: {
  level: Level
  stories: StoryOffer[]
  lang: string
  here: Set<string>
}) {
  const { level, stories, lang, here } = props
  if (stories.length === 0) return null
  return (
    <section aria-label={LEVELS[level].name}>
      <h2>{LEVELS[level].name}</h2>
      <p className="hint">{LEVELS[level].about}</p>
      <ul>
        {stories.map((story) => (
          <StoryRow
            key={story.id}
            story={story}
            lang={lang}
            here={here.has(storyLessonId(lang, story.id))}
          />
        ))}
      </ul>
    </section>
  )
}

function StoryRow({ story, lang, here }: { story: StoryOffer; lang: string; here: boolean }) {
  const id = storyLessonId(lang, story.id)
  const all = useDownload(allStories(lang))
  return (
    <li className="story">
      <span className="thumb-place" aria-hidden="true">
        <img src={PLACE + story.cover.file} alt="" loading="lazy" />
      </span>
      <div>
        <strong lang={lang}>{story.title}</strong>
        <span className="hint">
          {story.english && `${story.english}, by `}
          {!story.english && 'By '}
          {story.author}
        </span>
      </div>
      {here ? (
        <a className="button" href={`#/read/${id}`} aria-label={`Read ${story.title}`}>
          Read
        </a>
      ) : (
        !all && (
          <DownloadButton
            id={id}
            what={`the story ${story.title}`}
            label="Download"
            ready={`${story.title} is in your library`}
            start={() => downloadStories(id, [story], lang)}
          />
        )
      )}
    </li>
  )
}
