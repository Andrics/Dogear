import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Lesson } from '../db'
import { useShown } from '../look'
import { Thumbnail } from './Thumbnail'

/** The picture, title and course of a lesson, as they stand above its text. */
export function LessonTitle({ lesson }: { lesson: Lesson }) {
  const { id, lang, course } = lesson
  const title = useShown(lang)(lesson.title)
  // Undefined until it is known whether there is one, so that the letter doesn't flash.
  const picture = useLiveQuery(async () => (await db.pictures.get(id)) ?? null, [id])
  return (
    <header className="lesson-title">
      {picture === undefined ? (
        <span className="thumb-place" />
      ) : (
        <Thumbnail title={title} lang={lang} picture={picture ?? undefined} />
      )}
      <div>
        <h1 lang={lang} dir="auto">
          {title}
        </h1>
        {course && <p className="hint">{course}</p>}
      </div>
    </header>
  )
}
