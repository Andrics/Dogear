import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { DownloadButton } from '../components/DictionaryDownload'
import { Icon } from '../components/Icon'
import { SentenceSets } from '../components/SentenceSets'
import { db } from '../db'
import { megabytes, PLACE, useDownload } from '../dictionaries'
import { BOOK_LANGUAGES } from '../lib/books'
import { language } from '../lib/languages'
import { LEVELS, type Level, type StoryOffer, storyLessonId } from '../lib/stories'
import { useSettings } from '../store'
import { allStories, downloadStories, getStories, sizeOf, voicesSize } from '../stories'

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
  const heard = useLiveQuery(async () => new Set(await db.recordings.toCollection().primaryKeys()))
  const all = useDownload(allStories(lang))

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
  const silent = stories?.filter((s) => s.audio && !heard?.has(storyLessonId(lang, s.id))) ?? []
  const allVoices = megabytes(sizeOf(missing) + voicesSize(silent))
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
      ) : !stories || !here || !heard ? (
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
            {stories.some((s) => s.audio) &&
              ' Some can be read to you by a person instead of the voice of your device.'}
          </p>
          {(missing.length > 1 || silent.length > 1) && (
            <div className="all-stories">
              {missing.length > 1 && (
                <DownloadButton
                  id={allStories(lang)}
                  what={`all ${name} stories`}
                  label={`Download all ${missing.length} (${megabytes(sizeOf(missing))})`}
                  ready="The stories are in your library"
                  start={() => downloadStories(allStories(lang), missing, lang)}
                />
              )}
              {silent.length > 1 && !(all && missing.length > 1) && (
                <DownloadButton
                  id={allStories(lang)}
                  what={`all ${name} recordings`}
                  label={
                    missing.length > 1
                      ? `Download all with ${silent.length} recordings (${allVoices})`
                      : `Add all ${silent.length} recordings (${allVoices})`
                  }
                  ready="The stories and their recordings are in your library"
                  start={() => downloadStories(allStories(lang), stories, lang, true)}
                />
              )}
            </div>
          )}
          {([1, 2, 3] as Level[]).map((level) => (
            <StoryLevel
              key={level}
              level={level}
              stories={stories.filter((s) => s.level === level)}
              lang={lang}
              here={here}
              heard={heard}
            />
          ))}
        </>
      )}
      {BOOK_LANGUAGES.has(lang) && (
        <section aria-label="Audiobooks">
          <h2>Looking for more?</h2>
          <p>
            Classic {name} books, read by volunteers, with the text that follows along. They are for
            when you read well already.
          </p>
          <a className="button" href="#/books">
            <Icon name="library" />
            {name} audiobooks
          </a>
        </section>
      )}
      {!problem && stories && here && heard && (
        <SentenceSets lang={lang} name={name} here={here} heard={heard} />
      )}
    </main>
  )
}

function StoryLevel(props: {
  level: Level
  stories: StoryOffer[]
  lang: string
  here: Set<string>
  /** Which lessons have a recording. */
  heard: Set<string>
}) {
  const { level, stories, lang, here, heard } = props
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
            heard={heard.has(storyLessonId(lang, story.id))}
          />
        ))}
      </ul>
    </section>
  )
}

function StoryRow(props: { story: StoryOffer; lang: string; here: boolean; heard: boolean }) {
  const { story, lang, here, heard } = props
  const id = storyLessonId(lang, story.id)
  const all = useDownload(allStories(lang))
  const own = useDownload(id)
  const { audio, title } = story
  const adding = audio && `${here ? 'Add' : 'With'} recording (${megabytes(audio.size)})`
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
      <div className="story-actions">
        {here ? (
          <a className="button" href={`#/read/${id}`} aria-label={`Read ${title}`}>
            Read
          </a>
        ) : (
          !all && (
            <DownloadButton
              id={id}
              what={`the story ${title}`}
              label="Download"
              ready={`${title} is in your library`}
              start={() => downloadStories(id, [story], lang)}
            />
          )
        )}
        {adding && !heard && !all && (here || !own) && (
          <DownloadButton
            id={id}
            what={`the recording of ${title}`}
            label={adding}
            name={`${adding}, ${title}`}
            ready={`${title} has its recording`}
            start={() => downloadStories(id, [story], lang, true)}
          />
        )}
      </div>
    </li>
  )
}
