import type { Bookmark } from '../lib/bookmarks'
import type { Sentence } from '../lib/text'
import { useShown } from '../look'
import { Icon } from './Icon'

/** The bookmarks of a lesson, with a button to add one at the current place. */
export function Bookmarks(props: {
  bookmarks: Bookmark[]
  sentences: Sentence[]
  lang: string
  /** Sentence that a new bookmark would be at. */
  place: number
  pageOf: (sentence: number) => number
  onSet: (sentence: number, on: boolean) => void
  onOpen: (sentence: number) => void
}) {
  const { bookmarks, sentences, lang, place } = props
  const shown = useShown(lang)
  const here = bookmarks.some((mark) => mark.sentence === place)
  return (
    <div className="bookmarks">
      <button type="button" className="primary" onClick={() => props.onSet(place, !here)}>
        {here ? 'Remove the bookmark here' : 'Add a bookmark here'}
      </button>
      <p className="hint" lang={lang}>
        {shown(sentences[place]?.text ?? '')}
      </p>
      {bookmarks.length > 0 && (
        <ul>
          {bookmarks.map(({ sentence }) => (
            <li key={sentence}>
              <button type="button" className="quiet" onClick={() => props.onOpen(sentence)}>
                <span lang={lang}>{shown(sentences[sentence]?.text ?? '')}</span>
                <small>Page {props.pageOf(sentence) + 1}</small>
              </button>
              <button
                type="button"
                className="round quiet"
                aria-label={`Remove the bookmark at ${sentences[sentence]?.text}`}
                onClick={() => props.onSet(sentence, false)}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
