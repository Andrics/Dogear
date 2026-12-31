import { useLiveQuery } from 'dexie-react-hooks'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { type Found, inOrder, lookUpOnDevice } from '../dictionaries'
import { dictionaryLinks, type Entry, type Sense } from '../lib/dictionary'
import { hanzi } from '../lib/hanzi'
import { language } from '../lib/languages'
import { sentenceId } from '../lib/sentences'
import { newTerm, STATUS_NAMES, type Status, type Term, termId, withStatus } from '../lib/terms'
import type { Sentence } from '../lib/text'
import { useLook, useShown } from '../look'
import { speak } from '../speech'
import {
  cachedLookup,
  getVocabulary,
  removeTerms,
  saveSentence,
  saveTerm,
  useSettings,
  useVocabulary,
} from '../store'
import { translate } from '../translate'
import { Accents } from './Accents'
import { DictionaryDownload } from './DictionaryDownload'
import { FixWords } from './FixWords'
import { Icon } from './Icon'
import { SaveSentence } from './SaveSentence'
import { StatusPicker } from './StatusPicker'
import { toastError } from './Toast'

export interface Selected {
  lang: string
  /** As written in the lesson. */
  text: string
  parts: string[]
  sentence: Sentence
  /** Its first and last token there. Missing when it goes on in the next line. */
  range?: { from: number; to: number }
  /** The rest of the sentence. */
  after: string
  /** A translation that came with the lesson. */
  translation?: string
}

interface Props {
  selected: Selected
  onClose: () => void
  /** Grows or shrinks the selection by a word. */
  onExtend: (by: 1 | -1) => void
  canExtend: { grow: boolean; shrink: boolean }
  /** Words were joined or split. The one at this place in the sentence should be selected. */
  onFixed: (sentence: Sentence, place: number) => void
}

export function WordPanel({ selected, onClose, onExtend, canExtend, onFixed }: Props) {
  const { lang, text, parts, sentence } = selected
  const id = termId(lang, parts)
  const settings = useSettings()
  const term = useVocabulary().all.get(id)
  const shown = useShown(lang)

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

  const fix = (
    <FixWords
      key={`${sentence.index} ${selected.range?.from} ${selected.range?.to}`}
      selected={selected}
      onFixed={onFixed}
    />
  )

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
        <h2 lang={lang}>{shown(text)}</h2>
        <button type="button" className="round quiet" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>

      <StatusPicker value={term?.status ?? null} onChange={setStatus} />
      <p className="hint">{term ? STATUS_NAMES[term.status] : 'New word'}</p>
      {/* Without spaces, words are often cut wrongly. Elsewhere that is rare. */}
      {language(lang).unspaced && fix}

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
      {!language(lang).unspaced && fix}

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
export function TextField(props: {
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

/** What the dictionaries say about a word. */
export function Definitions(props: {
  selected: Pick<Selected, 'text' | 'parts' | 'lang' | 'after'>
  auto: boolean
  translateTo: string
  onUse: (meaning: string) => void
}) {
  const { text, parts, lang, after } = props.selected
  const norm = parts.join(' ')
  const [asked, setAsked] = useState(false)
  /** Null until the dictionaries on this device have been tried. Without a match it's empty. */
  const [onDevice, setOnDevice] = useState<Found[] | null>(null)
  const [online, setOnline] = useState<Entry[] | null>(null)
  const [error, setError] = useState('')
  /** Names every edition of every dictionary, so empty means that there is none. */
  const there = useLiveQuery(
    async () => (await inOrder(lang)).map((d) => d.stored.file).join('|'),
    [lang],
  )

  // Runs again when a download finishes, so the open word gets its answer from it.
  useEffect(() => {
    if (there === undefined) return
    let wanted = true
    lookUpOnDevice(text, after, lang)
      .catch(() => [])
      .then((found) => wanted && setOnDevice(found))
    return () => {
      wanted = false
    }
  }, [there, text, after, lang])

  const missing = onDevice?.length === 0
  const goOnline = missing && (props.auto || asked)
  useEffect(() => {
    if (!goOnline) return
    let wanted = true
    setError('')
    cachedLookup(text, norm, lang).then(
      ({ base, ...own }) => {
        if (!wanted) return
        // The base form carries the real meaning, so it goes first.
        setOnline([...(base ? [base] : []), ...(own.senses.length > 0 ? [own] : [])])
      },
      () => {
        if (!wanted) return
        setError(
          navigator.onLine
            ? "The online dictionary can't be reached right now."
            : "You're offline, so the online dictionary can't be reached.",
        )
      },
    )
    return () => {
      wanted = false
    }
  }, [goOnline, text, norm, lang])

  const entries = goOnline ? online : null
  const nothing = entries?.length === 0
  return (
    <section className="definitions" aria-label="Dictionary" aria-live="polite">
      {missing && !goOnline && (
        <button type="button" onClick={() => setAsked(true)}>
          Look it up online
        </button>
      )}
      {goOnline && !entries && !error && <p className="hint">Looking it up</p>}
      {goOnline && error && <p className="hint">{error}</p>}
      {nothing && (
        <p className="hint">
          No dictionary entry for this.
          {language(lang).joins &&
            ` ${language(lang).name} writes small words and endings onto other words, and the dictionary mostly lists words without them.`}
        </p>
      )}
      {onDevice?.map(({ id, name, entries }) => (
        <Fragment key={id}>
          {(name || onDevice.length > 1) && (
            <p className="hint dictionary-name">{name || 'Downloaded dictionary'}</p>
          )}
          {entries.map((entry, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two entries can share a word and reading
            <Senses key={i} {...entry} lang={lang} onUse={props.onUse} />
          ))}
        </Fragment>
      ))}
      {entries?.map((entry, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two entries can share a word and reading
        <Senses key={i} {...entry} lang={lang} onUse={props.onUse} />
      ))}
      {/* Without an entry, the word itself may still have an accent. */}
      {lang === 'ja' && missing && !entries?.length && <Accents word={text} />}
      {(error || nothing || props.translateTo !== 'en') && (
        <Translation text={text} lang={lang} to={props.translateTo} onUse={props.onUse} />
      )}
      {there === '' && (
        <DictionaryDownload
          lang={lang}
          label={`Download a ${language(lang).name} dictionary for offline use`}
        />
      )}
    </section>
  )
}

function Senses(props: Entry & { lang: string; onUse: (meaning: string) => void }) {
  const { readings } = useLook(props.lang)
  const reading =
    readings === 'zhuyin' && props.reading
      ? hanzi()?.zhuyinOf(props.word.split(' / ')[0] as string, props.reading)
      : props.reading
  return (
    <div className="senses">
      <h3 lang={props.lang}>
        {props.word} {reading && <span className="spoken">{reading}</span>}
      </h3>
      {props.lang === 'ja' && <Accents word={props.word} reading={props.reading} />}
      {props.senses.map((sense, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes once shown
        <SenseLines key={i} {...sense} onUse={props.onUse} />
      ))}
    </div>
  )
}

const FIRST_LINES = 5

function SenseLines(props: Sense & { onUse: (meaning: string) => void }) {
  const [all, setAll] = useState(false)
  const { partOfSpeech, definitions } = props
  // Hiding a single line would take as much room as showing it.
  const shown = all || definitions.length <= FIRST_LINES + 1 ? undefined : FIRST_LINES
  return (
    <div>
      {partOfSpeech && <span className="hint">{partOfSpeech}</span>}
      {definitions.slice(0, shown).map((definition) => (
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
      {shown && (
        <button type="button" className="link" onClick={() => setAll(true)}>
          Show {definitions.length - shown} more
        </button>
      )}
    </div>
  )
}

export function Translation(props: {
  text: string
  lang: string
  to: string
  label?: string
  onUse?: (meaning: string) => void
  onResult?: (translation: string) => void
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
          .then((found) => {
            setResult(found)
            props.onResult?.(found)
          }, toastError)
          .finally(() => setBusy(false))
      }}
    >
      {busy ? 'Translating' : (props.label ?? 'Translate')}
    </button>
  )
}

export function SentenceTools(props: {
  lang: string
  text: string
  ready: string | undefined
  translateTo: string
  rate: number
}) {
  const [shown, setShown] = useState(false)
  const write = useShown(props.lang)
  const [translated, setTranslated] = useState('')
  const card = useVocabulary().sentences.get(sentenceId(props.lang, props.text.trim()))
  const ready = props.translateTo === 'en' ? props.ready : undefined
  return (
    <section className="sentence-tools" aria-label="Sentence">
      <p lang={props.lang}>{write(props.text)}</p>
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
            onResult={setTranslated}
          />
        )}
        <button
          type="button"
          onClick={() => speak(props.text, props.lang, props.rate).catch(toastError)}
        >
          Hear sentence
        </button>
        <SaveSentence lang={props.lang} text={props.text} meaning={ready ?? translated} />
      </div>
      {card && (
        <TextField
          label="What the sentence means"
          placeholder="Write it, or translate the sentence"
          value={card.meaning}
          onSave={(meaning) =>
            saveSentence({ ...card, meaning, updatedAt: Date.now() }).catch(toastError)
          }
        />
      )}
    </section>
  )
}
