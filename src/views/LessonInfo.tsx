import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { Icon } from '../components/Icon'
import { LevelFlair } from '../components/LevelFlair'
import { Thumbnail } from '../components/Thumbnail'
import { WithLesson } from '../components/WithLesson'
import { COUNTS, useWordCounts } from '../components/WordCounts'
import { db, type Lesson } from '../db'
import { useDifficulty } from '../difficulty'
import { DIFFICULTIES, type NoLevel } from '../lib/difficulty'
import { language } from '../lib/languages'
import { lessonPath, previewOf, progressOf } from '../lib/lesson'
import { useShown } from '../look'
import { useRecount } from '../splitter'
import type { Vocabulary } from '../store'

/** What a lesson is like, before opening it. */
export function LessonInfo({ id }: { id: string }) {
  return (
    <WithLesson id={id}>
      {(lesson, vocabulary) => <Info lesson={lesson} vocabulary={vocabulary} />}
    </WithLesson>
  )
}

const NO_LEVEL: Record<NoLevel, (name: string) => string> = {
  language: (name) => `Dogear can't tell yet how hard ${name} texts are.`,
  short: () => 'The text is too short to tell how hard it is.',
  sentences: () => "Without full stops in the text, Dogear can't tell how hard it is.",
}

function Info({ lesson, vocabulary }: { lesson: Lesson; vocabulary: Vocabulary }) {
  const { id, lang, text, vocab } = lesson
  const only = useMemo(() => [lesson], [lesson])
  useRecount(only)
  const level = useDifficulty(only)(lesson)
  const shown = useShown(lang)
  const counts = useWordCounts(lesson, vocabulary)
  const preview = useMemo(() => previewOf(text), [text])
  const more = useLiveQuery(async () => {
    const [picture, recorded, filmed] = await Promise.all([
      db.pictures.get(id),
      db.recordings.where('lessonId').equals(id).count(),
      db.videos.where('lessonId').equals(id).count(),
    ])
    return { picture, recorded: recorded > 0, filmed: filmed > 0 }
  }, [id])
  if (!more) return null

  const counted = counts.known + counts.seen + counts.unknown
  const ignored = vocab.length - counted
  const facts = [
    lesson.course,
    progressOf(lesson) ?? 'Not started',
    more.recorded && 'With audio',
    more.filmed && 'With video',
  ].filter(Boolean)

  return (
    <main className="page narrow lesson-info">
      <header>
        <a className="round quiet" href="#/library" aria-label="Back to the library">
          <Icon name="back" />
        </a>
        <Thumbnail title={shown(lesson.title)} lang={lang} picture={more.picture} />
        <div>
          <h1 lang={lang}>{shown(lesson.title)}</h1>
          <p className="hint">{facts.join(' · ')}</p>
        </div>
      </header>

      <a className="button primary" href={`#/${lessonPath(lesson, more.filmed)}`}>
        Open lesson
      </a>

      {vocab.length > 0 && (
        <section aria-label="Words in this lesson">
          <dl className="count-bars">
            {COUNTS.map(({ key, name, about }) => (
              <div key={key} className={`count-${key}`}>
                <dt>
                  {name}
                  {about && <small>{about}</small>}
                </dt>
                <dd>{counts[key].toLocaleString()}</dd>
                <span className="count-bar" aria-hidden="true">
                  <i style={{ width: `${(100 * counts[key]) / (counted || 1)}%` }} />
                </span>
              </div>
            ))}
          </dl>
          <p className="hint">
            {lesson.words.toLocaleString()} words in total, {vocab.length.toLocaleString()}{' '}
            different{ignored > 0 && `, ${ignored.toLocaleString()} of them ignored`}
          </p>
        </section>
      )}

      {text && level && (
        <section aria-label="Difficulty">
          <h2>Difficulty</h2>
          {typeof level === 'string' ? (
            <p className="hint">{NO_LEVEL[level](language(lang).name)}</p>
          ) : (
            <>
              <p>
                <LevelFlair level={level} /> {DIFFICULTIES[level - 1]?.about}
              </p>
              <p className="hint">
                Dogear's own estimate, from how common the words are and how long the sentences are.
                It isn't an official level, and it can be one off.
              </p>
            </>
          )}
        </section>
      )}

      {preview && (
        <section>
          <h2>Preview</h2>
          <p className="preview" lang={lang} dir={language(lang).rtl ? 'rtl' : 'ltr'}>
            {shown(preview)}
          </p>
        </section>
      )}
    </main>
  )
}
