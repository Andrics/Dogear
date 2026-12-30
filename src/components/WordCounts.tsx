import { useMemo } from 'react'
import type { Lesson } from '../db'
import { countWords } from '../lib/lesson'
import type { Vocabulary } from '../store'

/** How well the different words of a lesson are known. */
export const useWordCounts = ({ vocab }: Lesson, { words }: Vocabulary) =>
  useMemo(() => countWords(vocab, words), [vocab, words])

export const COUNTS = [
  { key: 'known', name: 'Known', about: '' },
  { key: 'seen', name: 'Seen', about: 'Saved, and not known yet' },
  { key: 'unknown', name: 'Unknown', about: 'Never saved' },
] as const

/** The counts of a lesson in the library. */
export function WordCounts({ lesson, vocabulary }: { lesson: Lesson; vocabulary: Vocabulary }) {
  const counts = useWordCounts(lesson, vocabulary)
  if (lesson.vocab.length === 0) return null
  return (
    <div className="lesson-words">
      <span className="mix" aria-hidden="true">
        {COUNTS.map(({ key }) => (
          <i key={key} className={`count-${key}`} style={{ flexGrow: counts[key] }} />
        ))}
      </span>
      <dl className="counts" aria-label="Words in this lesson">
        {COUNTS.map(({ key, name }) => (
          <div key={key} className={`count-${key}`}>
            <dt>{name}</dt>
            <dd>{counts[key].toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
