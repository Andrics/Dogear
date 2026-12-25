import { useEffect } from 'react'
import { sentenceId } from '../lib/sentences'
import { addSentence, getVocabulary, removeSentence, useVocabulary } from '../store'
import { toastError } from './Toast'

/** Turns a sentence into a card, or removes that card. */
export function SaveSentence(props: {
  lang: string
  text: string
  /** Its translation, once there is one. A card saved before then gets it too. */
  meaning: string
}) {
  const { lang, text, meaning } = props
  const id = sentenceId(lang, text.trim())
  const saved = useVocabulary().sentences.has(id)

  useEffect(() => {
    if (meaning && getVocabulary().sentences.has(id)) {
      addSentence(lang, text, meaning).catch(toastError)
    }
  }, [id, lang, text, meaning])

  return (
    <button
      type="button"
      onClick={() =>
        (saved ? removeSentence(id) : addSentence(lang, text, meaning)).catch(toastError)
      }
    >
      {saved ? 'Remove sentence card' : 'Save sentence'}
    </button>
  )
}
