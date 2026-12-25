import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { db, type Lesson } from '../db'
import { usePrepared } from '../splitter'
import { updateSettings, useSettings, useVocabulary, type Vocabulary } from '../store'
import { toastError } from './Toast'

/** Shows a view of one lesson, once the lesson and the words of its language are there. */
export function WithLesson(props: {
  id: string
  /** Waits until Japanese is split into words, when that was downloaded. */
  split?: boolean
  children: (lesson: Lesson, vocabulary: Vocabulary) => React.ReactNode
}) {
  const { id } = props
  const lesson = useLiveQuery(async () => (await db.lessons.get(id)) ?? null, [id])
  const vocabulary = useVocabulary()
  const settings = useSettings()
  const prepared = usePrepared(props.split ? lesson : null)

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
  if (!prepared) return <Preparing />
  return props.children(lesson, vocabulary)
}

/** Only shows when it takes a moment. A lesson that was opened before is there at once. */
function Preparing() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 300)
    return () => clearTimeout(timer)
  }, [])
  if (!slow) return null
  return (
    <main className="page">
      <p className="hint" role="status">
        <span className="spinner" aria-hidden="true" /> Finding the words in this lesson
      </p>
    </main>
  )
}
