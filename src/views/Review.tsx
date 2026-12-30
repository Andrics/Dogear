import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Icon } from '../components/Icon'
import { toastError } from '../components/Toast'
import { db } from '../db'
import { localDate } from '../lib/progress'
import {
  aheadCards,
  countDue,
  KINDS,
  type Kind,
  MODES,
  type Mode,
  newSession,
  ofKind,
  pick,
  type Session,
  SIZES,
  upcoming,
} from '../lib/review'
import { isSentence, type SentenceCard } from '../lib/sentences'
import { dueCards, isLearning, type Term } from '../lib/terms'
import { speak } from '../speech'
import { undoReview, updateSettings, useSettings, useVocabulary, type Vocabulary } from '../store'
import { type Step, Study } from './Study'

/** How many cards to go over when none are due. */
const AHEAD = 20

const cardsOf = ({ all, sentences }: Vocabulary): (Term | SentenceCard)[] => [
  ...all.values(),
  ...sentences.values(),
]

interface Sitting {
  session: Session
  past: Step[]
}

export function Review() {
  const vocabulary = useVocabulary()
  const { reviewKind, reviewSize } = useSettings()
  const [session, setSession] = useState<Sitting | null>(null)
  const [over, setOver] = useState<Sitting | null>(null)

  const cards = cardsOf(vocabulary)
  const start = (ids: string[]) => {
    setOver(null)
    setSession({ session: newSession(ids), past: [] })
  }
  const actions = {
    due: ofKind(dueCards(cards), reviewKind),
    ahead: ofKind(aheadCards(cards), reviewKind),
    onStart: () => start(pick(cards, reviewKind, reviewSize)),
    onAhead: () => {
      const ahead = ofKind(aheadCards(cards), reviewKind)
      start(ahead.slice(0, AHEAD).map((c) => c.id))
    },
  }

  if (session) {
    return (
      <Study
        start={session.session}
        past={session.past}
        onEnd={(ended, past) => {
          setSession(null)
          setOver(past.length > 0 ? { session: ended, past } : null)
        }}
      />
    )
  }
  const last = over?.past.at(-1)
  if (over && last) {
    return (
      <Summary
        session={over.session}
        vocabulary={vocabulary}
        {...actions}
        onUndo={() =>
          undoReview(last.before, last.after)
            .then(() => {
              setOver(null)
              setSession({ session: last.session, past: over.past.slice(0, -1) })
            })
            .catch(toastError)
        }
      />
    )
  }
  return <Overview cards={cards} {...actions} />
}

interface Actions {
  due: (Term | SentenceCard)[]
  ahead: (Term | SentenceCard)[]
  onStart: () => void
  onAhead: () => void
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function Overview({ cards, due, ahead, onStart, onAhead }: Actions & { cards: Actions['due'] }) {
  const { lang, reviewFour, reviewKind, reviewMode, reviewSize, reviewSound } = useSettings()
  const today = useLiveQuery(async () => {
    const days = await db.activity.where('lang').equals(lang).toArray()
    const date = localDate()
    return days.reduce((sum, day) => sum + (day.date === date ? day.reviewed : 0), 0)
  }, [lang])
  const { fresh, learning, checks } = countDue(due)
  const { tomorrow, week } = upcoming(ofKind(cards, reviewKind))
  const now = reviewSize ? Math.min(reviewSize, due.length) : due.length

  return (
    <main className="page narrow">
      <section className="deck" aria-label="Ready to review">
        <span className="fold" aria-hidden="true" />
        {due.length > 0 ? (
          <>
            <h1>
              <strong>{due.length.toLocaleString()}</strong> ready to review
            </h1>
            <dl>
              <div className="deck-fresh">
                <dt>New</dt>
                <dd>{fresh}</dd>
              </div>
              <div className="deck-learning">
                <dt>Learning</dt>
                <dd>{learning}</dd>
              </div>
              <div className="deck-checks">
                <dt>Known, to check</dt>
                <dd>{checks}</dd>
              </div>
            </dl>
            <button type="button" className="primary start" onClick={onStart}>
              {now < due.length ? `Review ${now} now` : 'Start reviewing'}
            </button>
          </>
        ) : (
          <>
            <h1>Nothing to review</h1>
            <Learning cards={cards} />
            <div className="panel-row">
              {ahead.length > 0 && (
                <button type="button" className="primary" onClick={onAhead}>
                  Practise ahead
                </button>
              )}
              <a className="button" href="#/library">
                Read something
              </a>
            </div>
          </>
        )}
        <p className="hint">
          {[
            !!today && `${count(today, 'review')} done today.`,
            week > 0 && `Coming back: ${tomorrow} by tomorrow, ${week} within a week.`,
          ]
            .filter(Boolean)
            .join(' ')}
        </p>
      </section>

      <section className="settings" aria-label="Review options">
        <label className="setting">
          <span>
            How to review
            <small>{ABOUT[reviewMode]}</small>
          </span>
          <select
            aria-label="How to review"
            value={reviewMode}
            onChange={(e) => updateSettings({ reviewMode: e.target.value as Mode })}
          >
            {Object.entries(MODES).map(([mode, name]) => (
              <option key={mode} value={mode}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="setting">
          <span>What to review</span>
          <select
            value={reviewKind}
            onChange={(e) => updateSettings({ reviewKind: e.target.value as Kind })}
          >
            {Object.entries(KINDS).map(([kind, name]) => (
              <option key={kind} value={kind}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="setting">
          <span>Cards in one go</span>
          <select
            value={reviewSize}
            onChange={(e) => updateSettings({ reviewSize: Number(e.target.value) })}
          >
            {SIZES.map((size) => (
              <option key={size} value={size}>
                {size || 'All of them'}
              </option>
            ))}
          </select>
        </label>
        <label className="setting">
          <span>
            Show Hard and Easy
            <small>
              Forgot and Knew it are enough for good timing. These two fine-tune it, if you use them
              with care. Hard still means you knew it.
            </small>
          </span>
          <input
            type="checkbox"
            checked={reviewFour}
            onChange={(e) => updateSettings({ reviewFour: e.target.checked })}
          />
        </label>
        <label className="setting">
          <span>
            Play the sound by itself
            <small>
              With the answer, so it doesn't give anything away. Sentences from a lesson with timed
              audio or video play the original.
            </small>
          </span>
          <input
            type="checkbox"
            checked={reviewSound}
            onChange={(e) => updateSettings({ reviewSound: e.target.checked })}
          />
        </label>
      </section>
    </main>
  )
}

const ABOUT: Record<Mode, string> = {
  flip: 'See the word, and think of what it means.',
  listen: 'Only hear it at first, and think of what it means.',
  type: 'See the meaning, and write the word. Sentences are shown as usual.',
  mixed: 'New words are shown. Later you only hear them, and then you write them yourself.',
}

function Learning({ cards }: { cards: Actions['due'] }) {
  const learning = cards.filter((c) => isLearning(c.status))
  const sentences = learning.filter(isSentence).length
  const words = learning.length - sentences
  const parts = [
    words > 0 && count(words, 'word'),
    sentences > 0 && count(sentences, 'sentence'),
  ].filter(Boolean)
  return (
    <p>
      {parts.length > 0
        ? `You're learning ${parts.join(' and ')}. Each one comes back here when it's time to see it again.`
        : 'Save words and sentences while you read and they will come back here to practise.'}
    </p>
  )
}

function Summary(
  props: Actions & { session: Session; vocabulary: Vocabulary; onUndo: () => void },
) {
  const { session, vocabulary, due, ahead, onStart, onAhead, onUndo } = props
  const { lang, speechRate } = useSettings()
  const { done, missed } = session
  const atOnce = done.filter((id) => !missed.includes(id)).length
  const again = missed.flatMap((id) => vocabulary.all.get(id) ?? vocabulary.sentences.get(id) ?? [])
  return (
    <main className="page narrow">
      <section className="deck" aria-label="How it went">
        <span className="fold" aria-hidden="true" />
        <h1>{done.length} reviewed</h1>
        {done.length > 0 && (
          <p>
            {atOnce === done.length
              ? 'You knew every one of them right away.'
              : `You knew ${atOnce} of them right away.`}
          </p>
        )}
        {due.length > 0 && <p>{due.length} more are ready when you are.</p>}
        {due.length === 0 && <Learning cards={cardsOf(vocabulary)} />}
        <div className="panel-row">
          {due.length > 0 ? (
            <button type="button" className="primary" onClick={onStart}>
              Keep going
            </button>
          ) : (
            ahead.length > 0 && (
              <button type="button" onClick={onAhead}>
                Practise ahead
              </button>
            )
          )}
          <a className="button" href="#/library">
            Read something
          </a>
          <button type="button" className="quiet" onClick={onUndo}>
            <Icon name="undo" />
            Undo the last answer
          </button>
        </div>
      </section>
      {again.length > 0 && (
        <section className="missed">
          <h2>Worth another look</h2>
          <ul>
            {again.map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  className="round quiet"
                  aria-label={`Say ${card.text}`}
                  onClick={() => speak(card.text, lang, speechRate).catch(toastError)}
                >
                  <Icon name="sound" />
                </button>
                <span>
                  <strong lang={lang}>{card.text}</strong>
                  <span>{card.meaning}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
