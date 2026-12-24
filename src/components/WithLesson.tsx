import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect } from 'react'
import { db, type Lesson } from '../db'
import { updateSettings, useSettings, useVocabulary, type Vocabulary } from '../store'
import { toastError } from './Toast'

/** Shows a view of one lesson, once the lesson and the words of its language are there. */
export function WithLesson(props: {
  id: string
  children: (lesson: Lesson, vocabulary: Vocabulary) => React.ReactNode
}) {
  const { id } = props
  const lesson = useLiveQuery(async () => (await db.lessons.get(id)) ?? null, [id])
  const vocabulary = useVocabulary()
  const settings = useSettings()

  useEffect(() => {
    if (!lesson) return
    // A link can lead to a lesson in another language.
    if (lesson.lang !== settings.lang) updateSettings({ lang: lesson.lang }).catch(toastError)
  }, [lesson, settings.lang])

  if (lesson === undefined) return null
  if (lesson === null) {
    return (
      <main className="page">
        <h1>This lesson is gone</h1>
        <p>It may have been deleted.</p>
        <a className="button" href="#/library">
          Go to the library
        </a>
      </main>
    )
  }
  if (vocabulary.lang !== lesson.lang) return null
  return props.children(lesson, vocabulary)
}
