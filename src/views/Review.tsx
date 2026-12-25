import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon'
import { toastError } from '../components/Toast'
import { Definitions, Translation } from '../components/WordPanel'
import { JapaneseRuns } from '../lib/saved'
import { isSentence, type SentenceCard } from '../lib/sentences'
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
import { findPhrases, joinWords, type Token, tokenize, wordsOf } from '../lib/text'
import { speak } from '../speech'
import {
  count,
  saveCard,
  saveSentence,
  saveTerm,
  updateSettings,
  useSettings,
  useVocabulary,
  type Vocabulary,
} from '../store'
import { useStudyTime } from '../studytime'

const SESSION = 20

export function Review() {
  const vocabulary = useVocabulary()
  const { autoLookup, lang, reviewMode, speechRate, translateTo } = useSettings()
  const [queue, setQueue] = useState<string[]>(() => pick(vocabulary))
  const [done, setDone] = useState(0)
  const [shown, setShown] = useState(false)
  const [answer, setAnswer] = useState('')

  const card = queue
    .map((id) => vocabulary.all.get(id) ?? vocabulary.sentences.get(id))
    .find((c) => c && c.status !== IGNORED)
  useStudyTime(lang, card ? 'reviewing' : null)

  const grade = async (value: Grade) => {
    if (!card) return
    const [, ...rest] = queue.slice(queue.indexOf(card.id))
    setShown(false)
    setAnswer('')
    // A missed word comes back at the end of the session.
    setQueue(value === 'again' ? [...rest, card.id] : rest)
    if (value !== 'again') setDone(done + 1)
    await saveCard(review(card, value))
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

  if (!card) {
    const more = dueCards(cardsOf(vocabulary)).length
    const learning = cardsOf(vocabulary).filter((c) => isLearning(c.status))
    const sentences = learning.filter(isSentence).length
    const words = learning.length - sentences
    const parts = [
      words > 0 && `${words} ${words === 1 ? 'word' : 'words'}`,
      sentences > 0 && `${sentences} ${sentences === 1 ? 'sentence' : 'sentences'}`,
    ].filter(Boolean)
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
                  setQueue(pick(vocabulary))
                  setDone(0)
                }}
              >
                Keep going
              </button>
            </>
          ) : (
            <p>
              {parts.length > 0
                ? `You're learning ${parts.join(' and ')}. Each one comes back here when it's time to see it again.`
                : 'Save words and sentences while you read and they will come back here to practise.'}
            </p>
          )}
          <a className="button" href="#/library">
            Read something
          </a>
        </div>
      </main>
    )
  }

  const term = isSentence(card) ? null : card
  // Whole sentences are only ever recalled, since typing one tests spelling more than memory.
  // A word can't be typed without a meaning to go by.
  const typing = reviewMode === 'type' && !!term?.meaning
  const right =
    term !== null && joinWords(wordsOf(answer, lang), lang) === joinWords(term.parts, lang)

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
          {card.status === KNOWN ? 'You know this one. Still there?' : STATUS_NAMES[card.status]}
        </p>
        {typing && !shown ? (
          <>
            <p className="card-meaning">{term.meaning}</p>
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
            <h1 lang={lang} className={term ? undefined : 'whole'}>
              {card.text}
              <button
                type="button"
                className="round quiet"
                aria-label="Say it"
                onClick={() => speak(card.text, lang, speechRate).catch(toastError)}
              >
                <Icon name="sound" />
              </button>
            </h1>
            {typing && (
              <p className={right ? 'verdict right' : 'verdict wrong'} role="status">
                {right ? 'Right' : answer.trim() ? `You wrote “${answer.trim()}”` : 'Here it is'}
              </p>
            )}
            {term && <Context term={term} />}
            {shown ? (
              <>
                <p className="card-meaning">{card.meaning || 'No meaning saved yet'}</p>
                {isSentence(card) && !card.meaning && (
                  <Translation
                    key={card.id}
                    text={card.text}
                    lang={lang}
                    to={translateTo}
                    onResult={(meaning) =>
                      saveSentence({ ...card, meaning, updatedAt: Date.now() }).catch(toastError)
                    }
                  />
                )}
                {term && !term.meaning && (
                  <Definitions
                    key={card.id}
                    selected={{ lang, text: term.text, parts: term.parts, after: '' }}
                    auto={autoLookup}
                    translateTo={translateTo}
                    onUse={(meaning) =>
                      saveTerm({ ...term, meaning, updatedAt: Date.now() }).catch(toastError)
                    }
                  />
                )}
                {term?.note && <p>{term.note}</p>}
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
              <small>{waitLabel(card, value)}</small>
            </button>
          ))}
        </div>
      )}
    </main>
  )
}

const cardsOf = ({ all, sentences }: Vocabulary): (Term | SentenceCard)[] => [
  ...all.values(),
  ...sentences.values(),
]

function pick(vocabulary: Vocabulary): string[] {
  return dueCards(cardsOf(vocabulary))
    .slice(0, SESSION)
    .map((c) => c.id)
}

/** Finds a word in the sentence it was met in. */
function place(term: Term) {
  const { context, lang, parts } = term
  const tokens = tokenize(context, lang)
  if (lang !== 'ja') {
    return { tokens, match: findPhrases(tokens, new Map([[parts[0] as string, [term]]]))[0] }
  }
  const [match] = new JapaneseRuns([term]).find(tokens)
  const word = parts.join('')
  const at = context.toLowerCase().indexOf(word)
  if (match || at < 0) return { tokens, match }
  // It was saved before the words of this sentence were split differently.
  const end = at + word.length
  const cut = [context.slice(0, at), context.slice(at, end), context.slice(end)]
  return {
    tokens: cut.map((text): Token => ({ text, norm: null })),
    match: { start: 1, end: 2, phrase: term },
  }
}

/** The sentence a word was met in, with the word marked or left out. */
function Context({ term, hide = false }: { term: Term; hide?: boolean }) {
  if (!term.context) return null
  const { tokens, match } = place(term)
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
