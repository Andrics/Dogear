import { useCallback, useEffect, useRef, useState } from 'react'
import { dictionaryLinks, type Lookup, translate } from '../lib/dictionary'
import { newTerm, STATUS_NAMES, type Status, type Term, termId, withStatus } from '../lib/terms'
import type { Sentence } from '../lib/text'
import { speak } from '../speech'
import {
  cachedLookup,
  getVocabulary,
  removeTerms,
  saveTerm,
  useSettings,
  useVocabulary,
} from '../store'
import { Icon } from './Icon'
import { StatusPicker } from './StatusPicker'
import { toastError } from './Toast'

export interface Selected {
  lang: string
  /** As written in the lesson. */
  text: string
  parts: string[]
  sentence: Sentence
  /** A translation that came with the lesson. */
  translation?: string
}

interface Props {
  selected: Selected
  onClose: () => void
  /** Grows or shrinks the selection by a word. */
  onExtend: (by: 1 | -1) => void
  canExtend: { grow: boolean; shrink: boolean }
}

export function WordPanel({ selected, onClose, onExtend, canExtend }: Props) {
  const { lang, text, parts, sentence } = selected
  const id = termId(lang, parts)
  const settings = useSettings()
  const term = useVocabulary().all.get(id)

  const save = useCallback(
    (change: Partial<Term>) => {
      const existing = getVocabulary().all.get(id)
      const base =
        existing ??
        newTerm({
          lang,
          // German nouns keep their capital. Elsewhere it only marks the start of a sentence.
          text: parts.length > 1 || lang === 'de' ? text : (parts[0] as string),
          parts,
          context: sentence.text,
        })
      saveTerm({ ...base, ...change, updatedAt: Date.now() }).catch(toastError)
    },
    [id, lang, parts, sentence, text],
  )

  const setStatus = (status: Status) => {
    const existing = getVocabulary().all.get(id)
    if (existing) save(withStatus(existing, status))
    else {
      const { due } = newTerm({ lang, text, parts, status })
      save({ status, due })
    }
  }

  return (
    <aside className="panel" aria-label="Selected word">
      <header className="panel-head">
        <button
          type="button"
          className="round"
          aria-label="Say it"
          onClick={() => speak(text, lang, settings.speechRate).catch(toastError)}
        >
          <Icon name="sound" />
        </button>
        <h2 lang={lang}>{text}</h2>
        <button type="button" className="round quiet" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>

      <StatusPicker value={term?.status ?? null} onChange={setStatus} />
      <p className="hint">{term ? STATUS_NAMES[term.status] : 'New word'}</p>

      <TextField
        label="Meaning"
        placeholder="Write it, or tap one below"
        value={term?.meaning ?? ''}
        onSave={(meaning) => save({ meaning })}
      />

      <Definitions
        key={id}
        selected={selected}
        auto={settings.autoLookup}
        translateTo={settings.translateTo}
        onUse={(meaning) => {
          const current = getVocabulary().all.get(id)?.meaning
          save({ meaning: current ? `${current}; ${meaning}` : meaning })
        }}
      />

      <SentenceTools
        key={`${lang}-${sentence.text}`}
        lang={lang}
        text={sentence.text}
        ready={selected.translation}
        translateTo={settings.translateTo}
        rate={settings.speechRate}
      />

      {term && (
        <TextField
          label="Note"
          placeholder="Anything that helps you remember"
          value={term.note}
          onSave={(note) => save({ note })}
        />
      )}

      <div className="panel-row">
        <span className="hint">Phrase</span>
        <button type="button" disabled={!canExtend.grow} onClick={() => onExtend(1)}>
          Add next word
        </button>
        <button type="button" disabled={!canExtend.shrink} onClick={() => onExtend(-1)}>
          Drop last word
        </button>
      </div>

      <p className="links">
        {dictionaryLinks(text, lang, settings.translateTo).map((link) => (
          <a key={link.name} href={link.url} target="_blank" rel="noreferrer">
            {link.name}
          </a>
        ))}
        {term && (
          <button
            type="button"
            className="link"
            onClick={() => removeTerms([id]).catch(toastError)}
          >
            Make it new again
          </button>
        )}
      </p>
    </aside>
  )
}

/** Saves when it loses focus, or when it goes away while still being edited. */
function TextField(props: {
  label: string
  placeholder: string
  value: string
  onSave: (value: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const pending = useRef<() => void>(() => {})
  const commit = () => {
    if (draft !== null && draft.trim() !== props.value) props.onSave(draft.trim())
  }
  pending.current = commit
  useEffect(() => () => pending.current(), [])
  return (
    <label className="field">
      <span>{props.label}</span>
      <input
        value={draft ?? props.value}
        placeholder={props.placeholder}
        autoComplete="off"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          commit()
          setDraft(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
        }}
      />
    </label>
  )
}

function Definitions(props: {
  selected: Selected
  auto: boolean
  translateTo: string
  onUse: (meaning: string) => void
}) {
  const { text, parts, lang } = props.selected
  const norm = parts.join(' ')
  const [asked, setAsked] = useState(props.auto)
  const [lookup, setLookup] = useState<Lookup | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!asked) return
    let wanted = true
    cachedLookup(text, norm, lang).then(
      (found) => wanted && setLookup(found),
      () => {
        if (!wanted) return
        setError(
          navigator.onLine
            ? "The dictionary can't be reached right now."
            : "You're offline, so the dictionary can't be reached.",
        )
      },
    )
    return () => {
      wanted = false
    }
  }, [asked, text, norm, lang])

  if (!asked) {
    return (
      <button type="button" onClick={() => setAsked(true)}>
        Look it up
      </button>
    )
  }

  const found = lookup && lookup.senses.length > 0
  return (
    <section className="definitions" aria-label="Dictionary" aria-live="polite">
      {!lookup && !error && <p className="hint">Looking it up</p>}
      {error && <p className="hint">{error}</p>}
      {lookup && !found && <p className="hint">No dictionary entry for this.</p>}
      {/* The base form carries the real meaning, so it goes first. */}
      {lookup?.base && <Senses {...lookup.base} onUse={props.onUse} />}
      {found && <Senses {...lookup} onUse={props.onUse} />}
      {(error || (lookup && !found) || props.translateTo !== 'en') && (
        <Translation text={text} lang={lang} to={props.translateTo} onUse={props.onUse} />
      )}
    </section>
  )
}

function Senses(props: Lookup & { onUse: (meaning: string) => void }) {
  return (
    <div className="senses">
      <h3>{props.word}</h3>
      {props.senses.map((sense, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes once shown
        <div key={i}>
          <span className="hint">{sense.partOfSpeech}</span>
          {sense.definitions.slice(0, 5).map((definition) => (
            <button
              key={definition}
              type="button"
              className="sense"
              title="Use as the meaning"
              onClick={() => props.onUse(definition)}
            >
              {definition}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}

function Translation(props: {
  text: string
  lang: string
  to: string
  label?: string
  onUse?: (meaning: string) => void
}) {
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  if (result && props.onUse) {
    return (
      <button type="button" className="sense" onClick={() => props.onUse?.(result)}>
        {result}
      </button>
    )
  }
  if (result) return <p className="translation">{result}</p>
  return (
    <button
      type="button"
      disabled={busy || props.lang === props.to}
      onClick={() => {
        setBusy(true)
        translate(props.text, props.lang, props.to)
          .then(setResult, toastError)
          .finally(() => setBusy(false))
      }}
    >
      {busy ? 'Translating' : (props.label ?? 'Translate')}
    </button>
  )
}

function SentenceTools(props: {
  lang: string
  text: string
  ready: string | undefined
  translateTo: string
  rate: number
}) {
  const [shown, setShown] = useState(false)
  const ready = props.translateTo === 'en' ? props.ready : undefined
  return (
    <section className="sentence-tools" aria-label="Sentence">
      <p lang={props.lang}>{props.text}</p>
      {ready && shown && <p className="translation">{ready}</p>}
      <div className="panel-row">
        {ready && !shown && (
          <button type="button" onClick={() => setShown(true)}>
            Translate sentence
          </button>
        )}
        {!ready && (
          <Translation
            text={props.text}
            lang={props.lang}
            to={props.translateTo}
            label="Translate sentence"
          />
        )}
        <button
          type="button"
          onClick={() => speak(props.text, props.lang, props.rate).catch(toastError)}
        >
          Hear sentence
        </button>
      </div>
    </section>
  )
}
