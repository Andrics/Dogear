import { useEffect, useRef, useState } from 'react'
import { setBackHandler } from '../back'
import { type Clip, useClip } from '../clips'
import { Icon } from '../components/Icon'
import { written } from '../components/LessonText'
import { toastError } from '../components/Toast'
import { WordDetails } from '../components/WordDetails'
import { Definitions, Translation } from '../components/WordPanel'
import { foldHanzi } from '../lib/hanzi'
import {
  answered,
  check,
  drop,
  type Face,
  faceOf,
  gradesFor,
  HARD_AFTER,
  type Session,
  suggest,
  type Verdict,
} from '../lib/review'
import { SavedRuns } from '../lib/saved'
import { isSentence, type SentenceCard } from '../lib/sentences'
import {
  type Grade,
  IGNORED,
  KNOWN,
  review,
  STATUS_NAMES,
  type Status,
  type Term,
  waitLabel,
} from '../lib/terms'
import { findPhrases, roughTokens, type Token, tokenize } from '../lib/text'
import { dress, type Look, useLook, useShown } from '../look'
import { setSpeed } from '../smoothspeed'
import { speak, stopSpeaking } from '../speech'
import { prepareSaved } from '../splitter'
import {
  count,
  getVocabulary,
  saveCard,
  saveSentence,
  saveTerm,
  undoReview,
  updateSettings,
  useSettings,
  useVocabulary,
} from '../store'
import { useStudyTime } from '../studytime'

type Saved = Term | SentenceCard

const NAMES: Record<Grade, string> = {
  again: 'Forgot',
  hard: 'Hard',
  good: 'Knew it',
  easy: 'Easy',
}

/** An answer that can still be undone. */
export interface Step {
  /** As it was before the answer. */
  session: Session
  before: Saved
  after: Saved
}

/** Goes through the cards of a session, one at a time. */
export function Study(props: {
  start: Session
  past: Step[]
  onEnd: (session: Session, past: Step[]) => void
}) {
  const { onEnd } = props
  const { all, sentences } = useVocabulary()
  const { lang, readings, reviewFour, reviewMode, reviewSound } = useSettings()
  const grades = gradesFor(reviewFour)
  const [session, setSession] = useState(props.start)
  const [past, setPast] = useState(props.past)
  /** The turn and card whose answer is shown. */
  const [shownAt, setShownAt] = useState('')
  const [answer, setAnswer] = useState('')
  const [editing, setEditing] = useState<{ id: string; status: Status } | null>(null)
  /**
   * Set when the sound failed by itself, most likely for lack of a voice. Cards are then shown
   * instead of heard, and nothing plays until it's asked for.
   */
  const [silent, setSilent] = useState(false)
  /** Counts the times a card came up, since the same one can come up twice in a row. */
  const [turn, setTurn] = useState(0)
  const [, setSplit] = useState(false)
  const sound = useRef<SoundHandle>({ word: () => {}, sentence: () => {} })
  /** Changes are stored one after the other, so that undoing never overtakes a review. */
  const storing = useRef<Promise<unknown>>(Promise.resolve())

  const find = (id: string) => all.get(id) ?? sentences.get(id)
  const left = session.queue.flatMap((id) => {
    const found = find(id)
    // A card keeps its place while its details are open, whatever is changed there.
    return found && (found.status !== IGNORED || id === editing?.id) ? [found] : []
  })
  const card = left[0]
  const here = `${turn} ${card?.id}`
  const shown = shownAt === here
  const show = () => setShownAt(here)
  const edited = editing && find(editing.id)
  useStudyTime(lang, card ? 'reviewing' : null)

  const first = useRef({ left, readings })
  useEffect(() => {
    const { left, readings } = first.current
    if (lang !== 'ja' || readings === 'none') return
    prepareSaved(left.map((c) => (isSentence(c) ? c.text : c.context)).filter(Boolean))
      // Without them the cards are just shown without readings.
      .catch(() => {})
      .then(() => setSplit(true))
  }, [lang])

  const finished = !card && !editing
  const end = useRef(() => {})
  // Not before everything is stored, since the last answer can be undone from there too.
  end.current = () => void storing.current.then(() => onEnd(session, past))
  useEffect(() => {
    if (finished) end.current()
  }, [finished])
  useEffect(() => stopSpeaking, [])

  const next = (now: Session) => {
    stopSpeaking()
    setSession(now)
    setAnswer('')
    setTurn((n) => n + 1)
  }

  const store = (work: () => Promise<unknown>) => {
    storing.current = storing.current.then(work).catch(toastError)
  }

  const grade = (value: Grade) => {
    if (!card || !shown) return
    const after = review(card, value)
    setPast([...past, { session, before: card, after }])
    next(answered(session, card.id, value))
    store(async () => {
      await saveCard(after)
      await count(lang, 'reviewed')
    })
  }

  const undo = () => {
    const last = past.at(-1)
    if (!last) return
    setPast(past.slice(0, -1))
    next(last.session)
    store(() => undoReview(last.before, last.after))
  }

  const closeDetails = () => {
    if (!editing) return
    const { all, sentences } = getVocabulary()
    const now = all.get(editing.id) ?? sentences.get(editing.id)
    setEditing(null)
    // A removed card stays in the queue, since that can still be undone.
    if (!now) next(session)
    // A level picked by hand sets its own time to come back.
    else if (now.status !== editing.status) next(drop(session, editing.id))
  }

  useEffect(() => {
    setBackHandler(() => {
      if (editing) closeDetails()
      else end.current()
      return true
    })
    return () => setBackHandler(null)
  })

  // Stays the same while a card is up, also when it gets a meaning just then.
  const asked = useRef<{ at: string; face: Face }>(undefined)
  const at = `${here} ${silent}`
  if (card && asked.current?.at !== at) {
    const face = faceOf(card, reviewMode)
    asked.current = { at, face: silent && face === 'listen' ? 'flip' : face }
  }
  const face = asked.current?.face
  const typing = face === 'type'
  const verdict: Verdict | null =
    typing && shown && card && !isSentence(card) ? check(answer, card) : null
  const suggested = suggest(verdict, reviewFour)

  // Rebuilt on every render on purpose, so it always sees the current card.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing || !card || e.altKey || e.repeat) return
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, select')) return
      const key = e.key.toLowerCase()
      const chosen = grades[Number(key) - 1]
      if (e.ctrlKey || e.metaKey) {
        if (key !== 'z' || past.length === 0) return
        undo()
      } else if (key === ' ' || key === 'enter') {
        // On a button, these press it.
        if (target.closest('button, a')) return
        if (shown) grade(suggested)
        else show()
      } else if (chosen && shown) grade(chosen)
      else if (key === 's' && (shown || !typing)) sound.current.word()
      else if (key === 'p' && (shown || !typing)) sound.current.sentence()
      else if (key === 'z' && past.length > 0) undo()
      else if (key === 'e' && shown) setEditing({ id: card.id, status: card.status })
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!card || !face) return null
  const done = session.done.length

  return (
    <main className={edited ? 'study has-details' : 'study'}>
      <header className="study-head">
        <button
          type="button"
          className="round quiet"
          aria-label="Stop reviewing"
          onClick={() => end.current()}
        >
          <Icon name="close" />
        </button>
        <progress aria-label="Reviewed" max={done + left.length} value={done} />
        <span className="hint">{left.length} to go</span>
        <button
          type="button"
          className="round quiet"
          aria-label="Undo the last answer"
          title="Undo (Z)"
          disabled={past.length === 0}
          onClick={undo}
        >
          <Icon name="undo" />
        </button>
        <button
          type="button"
          className="round quiet"
          aria-label="Play the sound by itself"
          aria-pressed={reviewSound}
          onClick={() => {
            if (reviewSound) stopSpeaking()
            void updateSettings({ reviewSound: !reviewSound })
          }}
        >
          <Icon name={reviewSound ? 'sound' : 'mute'} />
        </button>
        <button
          type="button"
          className="round quiet"
          aria-label="Edit this card"
          title="Edit (E)"
          // Before the answer, it would give the answer away.
          disabled={!shown}
          onClick={() => setEditing({ id: card.id, status: card.status })}
        >
          <Icon name="edit" />
        </button>
      </header>

      <div className="study-body">
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the button below and the space bar do the same */}
        <article
          key={`${turn} ${card.id}`}
          className={shown || typing ? 'card' : 'card flips'}
          onClick={(e) => {
            const controls = 'button, a, input, video'
            if (!shown && !typing && !(e.target as HTMLElement).closest(controls)) show()
          }}
        >
          <span className="fold" aria-hidden="true" />
          <CardFace
            card={card}
            face={face}
            shown={shown}
            verdict={verdict}
            answer={answer}
            onAnswer={setAnswer}
            onShow={show}
            sound={sound}
            silent={silent}
            onSilent={() => setSilent(true)}
          />
        </article>
        {edited && <WordDetails key={edited.id} card={edited} onClose={closeDetails} />}
      </div>

      <footer className="study-actions">
        {shown ? (
          <div className="grades">
            {grades.map((value, i) => (
              <button
                key={value}
                type="button"
                className={`grade-${value}${value === suggested ? ' primary' : ''}`}
                title={`${NAMES[value]} (${i + 1})`}
                onClick={() => grade(value)}
              >
                {NAMES[value]}
                <small>{waitLabel(card, value)}</small>
              </button>
            ))}
          </div>
        ) : typing ? (
          <button type="submit" form="answer" className="primary">
            Check
          </button>
        ) : (
          <button type="button" className="primary" onClick={show}>
            Show answer
          </button>
        )}
        <p className="hint keys">
          {shown ? (
            <>
              {reviewFour ? (
                <>
                  <kbd>1</kbd> to <kbd>4</kbd> how well you knew it,
                </>
              ) : (
                <>
                  <kbd>1</kbd> forgot, <kbd>2</kbd> knew it,
                </>
              )}{' '}
              <kbd>Space</kbd> takes the marked one, <kbd>E</kbd> edit,
            </>
          ) : (
            <>
              <kbd>{typing ? 'Enter' : 'Space'}</kbd> shows the answer,
            </>
          )}{' '}
          <kbd>S</kbd> say it, <kbd>P</kbd> play the sentence, <kbd>Z</kbd> undo
        </p>
      </footer>
    </main>
  )
}

interface SoundHandle {
  word: () => void
  sentence: () => void
}

function CardFace(props: {
  card: Saved
  face: Face
  shown: boolean
  verdict: Verdict | null
  answer: string
  onAnswer: (answer: string) => void
  onShow: () => void
  sound: React.RefObject<SoundHandle>
  silent: boolean
  onSilent: () => void
}) {
  const { card, face, shown, verdict, answer, onShow, sound, silent, onSilent } = props
  const { autoLookup, lang, reviewSound, speechRate, translateTo } = useSettings()
  const term = isSentence(card) ? null : card
  const sentence = term ? term.context : card.text
  const clip = useClip(lang, sentence)
  const player = useRef<HTMLVideoElement>(null)
  const listening = face === 'listen' && !shown
  const hidden = !shown && face !== 'flip'

  /** Whether what plays now was asked for. */
  const asked = useRef(false)
  const failed = (error: unknown) => {
    toastError(error)
    if (listening || !asked.current) onSilent()
  }
  const say = (text: string) => {
    player.current?.pause()
    speak(text, lang, speechRate).catch(failed)
  }
  const playSentence = () => {
    const media = player.current
    if (!clip || !media) return say(sentence)
    stopSpeaking()
    media.currentTime = clip.start
    setSpeed(media, speechRate)
    media.play().catch((error) => {
      // Stopping it at once isn't a failure. Otherwise the voice of the device takes over.
      if ((error as DOMException).name !== 'AbortError') say(sentence)
    })
  }
  const playCard = () => (term ? say(term.text) : playSentence())
  const onAsk = (play: () => void) => () => {
    asked.current = true
    play()
  }
  sound.current = { word: onAsk(playCard), sentence: onAsk(() => sentence && playSentence()) }

  // Listening is about the sound, so there it always plays.
  const auto = listening || (shown && reviewSound && !silent)
  const ready = !!term || clip !== undefined
  const play = useRef(playCard)
  play.current = playCard
  useEffect(() => {
    if (!auto || !ready) return
    asked.current = false
    play.current()
  }, [auto, ready])

  const misses = card.memory?.misses ?? 0
  const { readings, characters } = useLook(lang)
  const look: Look = { readings: shown ? readings : 'none', characters }

  return (
    <>
      <p className="hint card-stage">
        {card.status === KNOWN ? 'You know this one. Still there?' : STATUS_NAMES[card.status]}
      </p>

      {listening ? (
        <>
          <button
            type="button"
            className="listen-again"
            aria-label="Play again"
            onClick={onAsk(playCard)}
          >
            <Icon name="sound" />
          </button>
          <p>What does it mean?</p>
          {term?.context && (
            <button type="button" onClick={onAsk(playSentence)}>
              Hear it in a sentence
            </button>
          )}
        </>
      ) : hidden && term ? (
        <>
          <p className="card-meaning">{term.meaning}</p>
          <Context term={term} look={look} hide />
          <form
            id="answer"
            className="answer"
            onSubmit={(e) => {
              e.preventDefault()
              onShow()
            }}
          >
            <input
              // biome-ignore lint/a11y/noAutofocus: typing is the only thing to do here
              autoFocus
              aria-label="The missing word"
              lang={lang}
              dir="auto"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={answer}
              onChange={(e) => props.onAnswer(e.target.value)}
            />
          </form>
        </>
      ) : (
        <h1 lang={lang} dir="auto" className={term ? undefined : 'whole'}>
          <span>
            {term ? <Heading term={term} look={look} /> : <Read card={card} look={look} />}
          </span>
          <button
            type="button"
            className="round quiet"
            aria-label="Say it"
            onClick={onAsk(playCard)}
          >
            <Icon name="sound" />
          </button>
        </h1>
      )}
      {verdict && (
        <p className={`verdict ${verdict}`} role="status">
          {verdict === 'right'
            ? 'Right'
            : !answer.trim()
              ? 'Here it is'
              : verdict === 'close'
                ? `Almost. You wrote “${answer.trim()}”`
                : `You wrote “${answer.trim()}”`}
        </p>
      )}
      {term && !hidden && <Context term={term} look={look} />}

      {clip && <Player ref={player} clip={clip} shown={shown && clip.filmed} />}

      {shown && (
        <div className="card-back" aria-live="polite">
          {sentence && (term || clip) && (
            <div className="panel-row">
              {term && (
                <button type="button" onClick={onAsk(playSentence)}>
                  <Icon name="sound" />
                  Hear the sentence
                </button>
              )}
              {term && (
                <Translation
                  key={sentence}
                  text={sentence}
                  lang={lang}
                  to={translateTo}
                  label="Translate it"
                />
              )}
              {clip && <span className="hint">From {clip.title}</span>}
            </div>
          )}
          <hr />
          <p className="card-meaning">{card.meaning || 'No meaning saved yet'}</p>
          {!term && !card.meaning && (
            <Translation
              text={card.text}
              lang={lang}
              to={translateTo}
              onResult={(meaning) =>
                saveSentence({
                  ...(card as SentenceCard),
                  meaning,
                  updatedAt: Date.now(),
                }).catch(toastError)
              }
            />
          )}
          {term && !term.meaning && (
            <Definitions
              selected={{ lang, text: term.text, parts: term.parts, after: '' }}
              auto={autoLookup}
              translateTo={translateTo}
              onUse={(meaning) =>
                saveTerm({ ...term, meaning, updatedAt: Date.now() }).catch(toastError)
              }
            />
          )}
          {term?.note && <p>{term.note}</p>}
          {misses >= HARD_AFTER && (
            <p className="hint tricky">
              This one keeps slipping away, {misses} times so far. A shorter meaning or a note with
              something that reminds you of it can help more than seeing it again. The pencil opens
              both.
            </p>
          )}
        </div>
      )}
    </>
  )
}

/** The lesson's own audio or video. Only a video is ever visible. */
function Player(props: {
  clip: Clip
  shown: boolean
  ref: React.RefObject<HTMLVideoElement | null>
}) {
  const { clip, shown, ref } = props
  const frame = useRef(0)
  /** Time updates come only four times a second, which would let the next word in. */
  const watch = () => {
    const media = ref.current
    if (!media || media.paused) return
    if (media.currentTime >= clip.end) media.pause()
    else frame.current = requestAnimationFrame(watch)
  }
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  return (
    // biome-ignore lint/a11y/useMediaCaption: the card has the text
    <video
      ref={ref}
      className="card-video"
      hidden={!shown}
      // Shows the picture of that moment before it's played.
      src={`${clip.src}#t=${clip.start}`}
      preload="auto"
      playsInline
      aria-label={`The moment in ${clip.title}`}
      onPlay={() => {
        cancelAnimationFrame(frame.current)
        watch()
      }}
      // Goes on while the page is out of sight, where there are no frames.
      onTimeUpdate={(e) => {
        if (e.currentTarget.currentTime >= clip.end) e.currentTarget.pause()
      }}
      onClick={(e) => {
        const media = e.currentTarget
        if (!media.paused) return media.pause()
        stopSpeaking()
        media.currentTime = clip.start
        void media.play().catch(() => {})
      }}
    />
  )
}

const Words = ({ tokens, look }: { tokens: Token[]; look: Look }) =>
  tokens.map((token, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the words of a sentence never move
    <span key={i}>{written(token, look.readings)}</span>
  ))

/** A whole sentence, with readings when there are any. */
function Read({ card: { text, lang }, look }: { card: Saved; look: Look }) {
  const shown = useShown(lang)
  if (look.readings === 'none') return shown(text)
  return <Words tokens={dress(tokenize(text, lang), lang, look)} look={look} />
}

/** The word itself, read as it is in its sentence. */
function Heading({ term, look }: { term: Term; look: Look }) {
  const { context, lang, text } = term
  if (context && (look.readings !== 'none' || look.characters !== 'original')) {
    const { tokens, match } = place(term)
    const { start, end } = match ?? { start: 0, end: 0 }
    const own = tokens.slice(start, end)
    if (own.map((t) => t.text).join('') === text) {
      return <Words tokens={dress(tokens, lang, look).slice(start, end)} look={look} />
    }
  }
  if (lang !== 'zh') return text
  return <Words tokens={dress(tokenize(text, lang), lang, look)} look={look} />
}

/** Finds a word in the sentence it was met in. */
function place(term: Term) {
  const { context, lang, parts } = term
  const tokens = tokenize(context, lang)
  if (lang !== 'ja' && lang !== 'zh') {
    const find = (tokens: Token[]) =>
      findPhrases(tokens, new Map([[parts[0] as string, [term]]]))[0]
    const match = find(tokens)
    if (match) return { tokens, match }
    // It may have been saved before its words were joined or split.
    const rough = roughTokens(context, lang)
    return { tokens: rough, match: find(rough) }
  }
  const [match] = new SavedRuns([term], lang === 'zh' ? foldHanzi : undefined).find(tokens)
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
function Context(props: { term: Term; hide?: boolean; look: Look }) {
  const { term, hide = false, look } = props
  if (!term.context) return null
  const { tokens: raw, match } = place(term)
  if (!match && hide) return null
  const { start, end } = match ?? { start: 0, end: 0 }
  const tokens = dress(raw, term.lang, look)
  return (
    <p className="context" lang={term.lang} dir="auto">
      <Words tokens={tokens.slice(0, start)} look={look} />
      {hide ? (
        <span className="gap">
          <span className="sr-only">missing word</span>
        </span>
      ) : (
        match && (
          <mark>
            <Words tokens={tokens.slice(start, end)} look={look} />
          </mark>
        )
      )}
      <Words tokens={tokens.slice(end)} look={look} />
    </p>
  )
}
