import { useEffect, useRef } from 'react'
import { dictionaryLinks } from '../lib/dictionary'
import { isSentence, type SentenceCard } from '../lib/sentences'
import { STATUS_NAMES, type Term, withStatus } from '../lib/terms'
import { useShown } from '../look'
import { speak } from '../speech'
import { getVocabulary, removeSentence, removeTerms, saveCard, useSettings } from '../store'
import { Icon } from './Icon'
import { StatusPicker } from './StatusPicker'
import { toast, toastError } from './Toast'
import { Definitions, SentenceTools, TextField, Translation } from './WordPanel'

type Saved = Term | SentenceCard

/** Everything about one saved word, phrase or sentence. Give it the card's id as its key. */
export function WordDetails({ card, onClose }: { card: Saved; onClose: () => void }) {
  const { speechRate, translateTo, autoLookup } = useSettings()
  const { lang, text } = card
  const shown = useShown(lang)(text)
  const box = useRef<HTMLElement>(null)

  useEffect(() => box.current?.focus({ preventScroll: true }), [])

  // A field saves itself just before a button does, so this starts from what is stored by then.
  const save = (change: (current: Saved) => Saved) => {
    const { all, sentences } = getVocabulary()
    saveCard(change(all.get(card.id) ?? sentences.get(card.id) ?? card)).catch(toastError)
  }
  const saveMeaning = (meaning: string) =>
    save((current) => ({ ...current, meaning, updatedAt: Date.now() }))

  const remove = async () => {
    await (isSentence(card) ? removeSentence(card.id) : removeTerms([card.id]))
    onClose()
    toast(`“${shown}” removed`, {
      label: 'Undo',
      run: () => saveCard({ ...card, updatedAt: Date.now() }).catch(toastError),
    })
  }

  return (
    <aside
      ref={box}
      className="word-details"
      aria-label={`Details of ${shown}`}
      tabIndex={-1}
      onKeyDown={(e) => {
        // In a field, Escape only leaves the field.
        if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) onClose()
      }}
    >
      <header className="panel-head">
        <button
          type="button"
          className="round"
          aria-label="Say it"
          onClick={() => speak(text, lang, speechRate).catch(toastError)}
        >
          <Icon name="sound" />
        </button>
        <h2 lang={lang} className={isSentence(card) ? 'whole' : undefined}>
          {shown}
        </h2>
        <button type="button" className="round quiet" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>

      <div className="word-details-body">
        <TextField
          label="Meaning"
          placeholder={
            isSentence(card) ? 'Write it, or translate it' : 'Write it, or tap one below'
          }
          value={card.meaning}
          onSave={saveMeaning}
        />

        {isSentence(card) ? (
          <Translation text={text} lang={lang} to={translateTo} onUse={saveMeaning} />
        ) : (
          <>
            <Definitions
              selected={{ text, parts: card.parts, lang, after: '' }}
              auto={autoLookup}
              translateTo={translateTo}
              onUse={(meaning) =>
                save((current) => ({
                  ...current,
                  meaning: current.meaning ? `${current.meaning}; ${meaning}` : meaning,
                  updatedAt: Date.now(),
                }))
              }
            />
            <p className="links">
              {dictionaryLinks(text, lang, translateTo).map((link) => (
                <a key={link.name} href={link.url} target="_blank" rel="noreferrer">
                  {link.name}
                </a>
              ))}
            </p>
            {card.context && (
              <SentenceTools
                lang={lang}
                text={card.context}
                ready={undefined}
                translateTo={translateTo}
                rate={speechRate}
              />
            )}
            <TextField
              label="Note"
              placeholder="Anything that helps you remember"
              value={card.note}
              onSave={(note) => save((current) => ({ ...current, note, updatedAt: Date.now() }))}
            />
          </>
        )}

        <button type="button" onClick={() => remove().catch(toastError)}>
          {isSentence(card) ? 'Remove sentence' : 'Remove word'}
        </button>
      </div>

      <footer>
        <p className="hint">{STATUS_NAMES[card.status]}</p>
        <StatusPicker
          value={card.status}
          onChange={(status) => save((current) => withStatus(current, status))}
        />
      </footer>
    </aside>
  )
}
