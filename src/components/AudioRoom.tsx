import { useEffect, useRef } from 'react'
import type { Lesson } from '../db'
import type { Paragraph, Sentence } from '../lib/text'
import { useSettings, type Vocabulary } from '../store'
import { Icon } from './Icon'
import { type SelectedBy, type Selection, WordArea } from './LessonText'
import { LessonTitle } from './LessonTitle'
import { Line } from './Line'

/** The whole text of a lesson, moving along with its recording. */
export function AudioRoom(props: {
  lesson: Lesson
  paragraphs: Paragraph[]
  sentences: Map<number, Sentence>
  vocabulary: Vocabulary
  selection: Selection | null
  /** The paragraph being spoken, or -1. */
  line: number
  /** The paragraph to start at while nothing is spoken yet. */
  start: number
  bookmarked: boolean
  onBookmark: () => void
  onSelect: (selection: Selection, by: SelectedBy) => void
  onCancel: () => void
  onClose: () => void
}) {
  const { lesson, paragraphs, selection, vocabulary, line, start, bookmarked } = props
  const { textSize } = useSettings()
  const list = useRef<HTMLDivElement>(null)
  const settled = useRef(false)
  const still = !!selection

  useEffect(() => {
    if (still) return
    const at = line === -1 ? start : line
    const smooth = settled.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    settled.current = true
    if (at <= 0 && line === -1) return
    list.current
      ?.querySelector(`[data-line="${at}"]`)
      ?.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'instant' })
  }, [line, start, still])

  return (
    <>
      <div className="room-head">
        <LessonTitle lesson={lesson} />
        <button
          type="button"
          className="round quiet"
          aria-label="Bookmark this place"
          aria-pressed={bookmarked}
          title="Bookmark this place"
          onClick={props.onBookmark}
        >
          <Icon name="bookmark" />
        </button>
        <button
          type="button"
          className="round quiet"
          aria-label="Leave audio mode"
          title="Leave audio mode"
          onClick={props.onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="room" ref={list}>
        <WordArea
          touch
          className={line === -1 ? 'spoken-text' : 'spoken-text following'}
          sentences={props.sentences}
          lang={lesson.lang}
          vocabulary={vocabulary}
          selection={selection}
          onSelect={props.onSelect}
          onCancel={props.onCancel}
          style={{ fontSize: textSize }}
        >
          {paragraphs.map((paragraph) => (
            <p
              key={paragraph.index}
              data-line={paragraph.index}
              aria-current={paragraph.index === line ? 'true' : undefined}
            >
              <Line
                paragraph={paragraph}
                vocabulary={vocabulary}
                selection={
                  selection &&
                  paragraph.sentences.some(
                    ({ index }) =>
                      index >= selection.sentence &&
                      index <= (selection.until ?? selection.sentence),
                  )
                    ? selection
                    : null
                }
              />
            </p>
          ))}
        </WordArea>
      </div>
    </>
  )
}
