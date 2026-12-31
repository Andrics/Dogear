import { useEffect, useState } from 'react'
import { useShown } from '../look'
import { useSettings } from '../store'
import { translate } from '../translate'
import { Icon } from './Icon'
import { SaveSentence } from './SaveSentence'

/** Translates words that were dragged over, and the line they are in when asked. */
export function TranslationPanel(props: {
  lang: string
  text: string
  line: string
  /** Opens the words as a phrase that can be saved. */
  onPhrase: () => void
  onClose: () => void
}) {
  const [whole, setWhole] = useState(false)
  const [translated, setTranslated] = useState('')
  const shown = useShown(props.lang)
  const text = whole ? props.line : props.text
  return (
    <aside className="panel" aria-label="Translation">
      <header className="panel-head">
        <h2 lang={props.lang}>{shown(text)}</h2>
        <button type="button" className="round quiet" aria-label="Close" onClick={props.onClose}>
          <Icon name="close" />
        </button>
      </header>
      <Translated key={text} text={text} lang={props.lang} onResult={setTranslated} />
      <div className="panel-row">
        {!whole && props.text !== props.line && (
          <button
            type="button"
            onClick={() => {
              setTranslated('')
              setWhole(true)
            }}
          >
            Translate the whole line
          </button>
        )}
        {!whole && (
          <button type="button" onClick={props.onPhrase}>
            Save as a phrase
          </button>
        )}
        <SaveSentence
          lang={props.lang}
          text={props.line}
          meaning={text === props.line ? translated : ''}
        />
      </div>
    </aside>
  )
}

function Translated(props: {
  text: string
  lang: string
  onResult: (translation: string) => void
}) {
  const { text, lang, onResult } = props
  const { translateTo } = useSettings()
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const same = lang === translateTo

  useEffect(() => {
    if (same) return
    let wanted = true
    translate(text, lang, translateTo).then(
      (found) => {
        if (!wanted) return
        setResult(found)
        onResult(found)
      },
      (reason) => {
        if (!wanted) return
        setError(
          navigator.onLine
            ? reason instanceof TypeError
              ? "The translation service can't be reached right now."
              : (reason as Error).message
            : "You're offline, so this can't be translated.",
        )
      },
    )
    return () => {
      wanted = false
    }
  }, [text, lang, translateTo, same, onResult])

  return (
    <p className={result ? 'translated' : 'hint'} aria-live="polite">
      {same
        ? 'This is already in the language you translate into. You can change that in Settings.'
        : result || error || 'Translating'}
    </p>
  )
}
