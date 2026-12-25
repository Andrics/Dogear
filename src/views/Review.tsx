import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon'
import { toastError } from '../components/Toast'
import {
  dueCards,
  type Grade,
  IGNORED,
  isLearning,
  KNOWN,
  review,
  STATUS_NAMES,
  type Term,
  waitLabel,
} from '../lib/terms'
import { findPhrases, tokenize, wordsOf } from '../lib/text'
import { speak } from '../speech'
import { count, saveTerm, updateSettings, useSettings, useVocabulary } from '../store'
import { useStudyTime } from '../studytime'

const SESSION = 20

export function Review() {
  const vocabulary = useVocabulary()
  const { lang, reviewMode, speechRate } = useSettings()
  const [queue, setQueue] = useState<string[]>(() => pick(vocabulary.all.values()))
  const [done, setDone] = useState(0)
  const [shown, setShown] = useState(false)
  const [answer, setAnswer] = useState('')

  const term = queue.map((id) => vocabulary.all.get(id)).find((t) => t && t.status !== IGNORED)
  useStudyTime(lang, term ? 'reviewing' : null)

  const grade = async (value: Grade) => {
    if (!term) return
    const [, ...rest] = queue.slice(queue.indexOf(term.id))
    setShown(false)
    setAnswer('')
    // A missed word comes back at the end of the session.
    setQueue(value === 'again' ? [...rest, term.id] : rest)
    if (value !== 'again') setDone(done + 1)
    await saveTerm(review(term, value))
    await count(lang, 'reviewed')
  }

  // Rebuilt on every render on purpose, so it always sees the current card.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, button, a')) return
      const grades: Record<string, Grade> = { '1': 'again', '2': 'hard', '3': 'good', '4': 'easy' }
      const chosen = grades[e.key]
      if (!shown && (e.key === ' ' || e.key === 'Enter')) setShown(true)
      else if (shown && chosen) grade(chosen).catch(toastError)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!term) {
    const more = dueCards(vocabulary.all.values()).length
    const learning = [...vocabulary.all.values()].filter((t) => isLearning(t.status)).length
    return (
      <main className="page narrow">
        <div className="empty">
          <h1>{done > 0 ? `${done} reviewed` : 'Nothing to review'}</h1>
          {more > 0 ? (
            <>
              <p>{more} more are ready when you are.</p>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  setQueue(pick(vocabulary.all.values()))
                  setDone(0)
                }}
              >
                Keep going
              </button>
            </>
          ) : (
            <p>
              {learning > 0
                ? `You're learning ${learning} ${learning === 1 ? 'word' : 'words'}. Each one comes back here when it's time to see it again.`
                : 'Save words while you read and they will come back here to practise.'}
            </p>
          )}
          <a className="button" href="#/library">
            Read something
          </a>
        </div>
      </main>
    )
  }

  const typing = reviewMode === 'type'
  const right = wordsOf(answer, lang).join(' ') === term.parts.join(' ')

  return (
    <main className="page narrow review">
      <header className="page-head">
        <p className="hint">
          {done} done, {queue.length} to go
        </p>
        <select
          aria-label="How to review"
          value={reviewMode}
          onChange={(e) => {
            setShown(false)
            setAnswer('')
            void updateSettings({ reviewMode: e.target.value as 'flip' | 'type' })
          }}
        >
          <option value="flip">Recall the meaning</option>
          <option value="type">Type the word</option>
        </select>
      </header>

      <article className="card">
        <span className="fold" aria-hidden="true" />
        <p className="hint">
          {term.status === KNOWN ? 'You know this one. Still there?' : STATUS_NAMES[term.status]}
        </p>
        {typing && !shown ? (
          <>
            <p className="card-meaning">{term.meaning || 'No meaning saved yet'}</p>
            <Context term={term} hide />
            <form
              className="answer"
              onSubmit={(e) => {
                e.preventDefault()
                setShown(true)
              }}
            >
              <input
                key={term.id}
                // biome-ignore lint/a11y/noAutofocus: typing is the only thing to do here
                autoFocus
                aria-label="The missing word"
                lang={lang}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
              />
              <button type="submit" className="primary">
                Check
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 lang={lang}>
              {term.text}
              <button
                type="button"
                className="round quiet"
                aria-label="Say it"
                onClick={() => speak(term.text, lang, speechRate).catch(toastError)}
              >
                <Icon name="sound" />
              </button>
            </h1>
            {typing && (
              <p className={right ? 'verdict right' : 'verdict wrong'} role="status">
                {right ? 'Right' : answer.trim() ? `You wrote “${answer.trim()}”` : 'Here it is'}
              </p>
            )}
            <Context term={term} />
            {shown ? (
              <>
                <p className="card-meaning">{term.meaning || 'No meaning saved yet'}</p>
                {term.note && <p>{term.note}</p>}
              </>
            ) : (
              <button type="button" className="primary" onClick={() => setShown(true)}>
                Show meaning
              </button>
            )}
          </>
        )}
      </article>

      {shown && (
        <div className="grades">
          {(['again', 'hard', 'good', 'easy'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={
                (typing ? (right ? value === 'good' : value === 'again') : value === 'good')
                  ? 'primary'
                  : undefined
              }
              onClick={() => grade(value).catch(toastError)}
            >
              {{ again: 'Forgot', hard: 'Hard', good: 'Knew it', easy: 'Easy' }[value]}
              <small>{waitLabel(term, value)}</small>
            </button>
          ))}
        </div>
      )}
    </main>
  )
}

function pick(terms: Iterable<Term>): string[] {
  return dueCards(terms)
    .slice(0, SESSION)
    .map((t) => t.id)
}

/** The sentence a word was met in, with the word marked or left out. */
function Context({ term, hide = false }: { term: Term; hide?: boolean }) {
  if (!term.context) return null
  const tokens = tokenize(term.context, term.lang)
  const [match] = findPhrases(tokens, new Map([[term.parts[0] as string, [term]]]))
  if (!match) return hide ? null : <p lang={term.lang}>{term.context}</p>
  const part = (from: number, to?: number) =>
    tokens
      .slice(from, to)
      .map((t) => t.text)
      .join('')
  return (
    <p className="context" lang={term.lang}>
      {part(0, match.start)}
      {hide ? (
        <span className="gap">
          <span className="sr-only">missing word</span>
        </span>
      ) : (
        <mark>{part(match.start, match.end)}</mark>
      )}
      {part(match.end)}
    </p>
  )
}
