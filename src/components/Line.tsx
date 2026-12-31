import { memo } from 'react'
import type { Paragraph } from '../lib/text'
import { useLook } from '../look'
import type { Vocabulary } from '../store'
import { type Selection, SentenceText, selectedTokens } from './LessonText'

/** One line of a text that is being played. */
export const Line = memo(function Line(props: {
  paragraph: Paragraph
  vocabulary: Vocabulary
  /** Only given to the lines it is in, so that the others stay as they are. */
  selection: Selection | null
}) {
  const { paragraph, vocabulary, selection } = props
  const look = useLook(vocabulary.lang)
  return paragraph.sentences.map((sentence, i) => (
    <SentenceText
      key={sentence.index}
      sentence={sentence}
      first={i === 0}
      vocabulary={vocabulary}
      {...selectedTokens(selection, sentence)}
      reading={false}
      look={look}
    />
  ))
})
