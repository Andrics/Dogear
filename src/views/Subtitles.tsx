import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { setBackHandler } from '../back'
import { HeadMenu } from '../components/HeadMenu'
import { Icon } from '../components/Icon'
import { chooseAudio } from '../components/MediaField'
import { AudioElsewhere, useStored } from '../components/MediaSync'
import { toast, toastError } from '../components/Toast'
import { Speed, Track } from '../components/Track'
import { Missing, useOpened } from '../components/VideoSource'
import { WithLesson } from '../components/WithLesson'
import { db, type Lesson, type Video } from '../db'
import { megabytes } from '../dictionaries'
import { clock } from '../lib/cues'
import { markOf } from '../lib/edition'
import { language } from '../lib/languages'
import { fileName } from '../lib/lesson'
import {
  addAt,
  endAt,
  joinNext,
  type Line,
  linesOf,
  shiftAll,
  splitLine,
  startAt,
  toLesson,
  toSrt,
} from '../lib/subtitles'
import { Automatic } from '../listening/Automatic'
import { applyTo, doneMessage, takeResult } from '../listening/job'
import { canListen } from '../listening/native'
import { saveFile } from '../platform'
import { lagOf, setSpeed } from '../smoothspeed'
import { stopSpeaking } from '../speech'
import { attachRecording } from '../store'
import { KEPT_OTHER, swapContent } from '../swap'
import { attachVideo, chooseVideo } from '../videos'
import { useWave } from '../waves'

/** Makes and changes subtitles for the video or the recording of a lesson. */
export function Subtitles({ id }: { id: string }) {
  const media = useLiveQuery(async () => {
    const [video, recording] = await Promise.all([db.videos.get(id), db.recordings.get(id)])
    return { video: video ?? null, recording: video ? null : (recording?.blob ?? null) }
  }, [id])
  if (!media) return null
  return (
    <WithLesson id={id}>
      {(lesson) => (
        <Maker
          key={`${id} ${media.video?.copy}`}
          lesson={lesson}
          video={media.video}
          recording={media.recording}
        />
      )}
    </WithLesson>
  )
}

/** People tap a moment after they hear a line start. In seconds. */
const REACTION = 0.2
const SAVE_AFTER = 800
const UNDO_STEPS = 200

function useSource(lesson: Lesson, recording: Blob | null) {
  const { opened, open } = useOpened(lesson.id)
  const [sound, setSound] = useState<string>()
  useEffect(() => {
    if (!recording) return
    const url = URL.createObjectURL(recording)
    setSound(url)
    return () => URL.revokeObjectURL(url)
  }, [recording])
  return {
    opened,
    open,
    src: recording ? sound : typeof opened === 'object' ? opened?.src : undefined,
  }
}

function Maker(props: { lesson: Lesson; video: Video | null; recording: Blob | null }) {
  const { lesson, video, recording } = props
  const { lang } = lesson
  const { opened, open, src } = useSource(lesson, recording)
  const inDropbox = !!useStored('video', lesson.id)
  const player = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(0)
  const [rate, setRate] = useState(1)
  const [problem, setProblem] = useState(false)
  /** What the browser says about a file that it can't play. */
  const [detail, setDetail] = useState('')
  // One file that can't be played says nothing about the next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new source gets a new chance
  useEffect(() => setProblem(false), [src])

  // The lines here are the ones that count. The lesson is only read once, and written to.
  const [lines, setLines] = useState(() => linesOf(lesson))
  /** The line that is timed next, or changed. One past the last when all are done. */
  const [at, setAt] = useState(() => {
    const first = lines.findIndex((l) => l.start === null)
    return first === -1 ? lines.length : first
  })
  const [editing, setEditing] = useState(false)
  const [menu, setMenu] = useState(false)
  /** How often automatic subtitles were asked for in the menu. */
  const [asked, setAsked] = useState(0)
  const past = useRef<{ lines: Line[]; at: number }[]>([])

  const latest = useRef(lines)
  const unsaved = useRef(false)
  /** The lesson as it was opened, and what it had after the last time the lines were stored. */
  const seen = useRef(lesson)
  const stored = useRef(markOf(lesson))
  const saving = useRef(Promise.resolve())
  const save = useCallback(() => {
    if (!unsaved.current) return saving.current
    unsaved.current = false
    // One after the other, since each has to know what the one before it stored.
    saving.current = saving.current
      .catch(() => {})
      .then(async () => {
        const { text, cues } = toLesson(latest.current)
        const { mark, keptOther } = await swapContent(seen.current, { text, cues }, stored.current)
        stored.current = mark
        if (keptOther) toast(KEPT_OTHER)
      })
    return saving.current
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: waits until the changes stop
  useEffect(() => {
    const timer = setTimeout(() => save().catch(toastError), SAVE_AFTER)
    return () => clearTimeout(timer)
  }, [lines, save])
  useLayoutEffect(() => {
    const saveNow = () => {
      save().catch(toastError)
    }
    document.addEventListener('visibilitychange', saveNow)
    return () => {
      document.removeEventListener('visibilitychange', saveNow)
      saveNow()
    }
  }, [save])
  useEffect(stopSpeaking, [])

  const show = (next: Line[], nextAt: number) => {
    latest.current = next
    unsaved.current = true
    setLines(next)
    setAt(nextAt)
  }
  const change = (next: Line[], nextAt = at) => {
    if (next === lines) return
    past.current = [...past.current.slice(-UNDO_STEPS), { lines, at }]
    show(next, nextAt)
  }
  const undo = () => {
    const before = past.current.pop()
    if (before) show(before.lines, before.at)
  }

  // Rebuilt on every render on purpose, so that it changes the lines that are here by then.
  useEffect(() =>
    takeResult(lesson.id, (pieces, purpose) => {
      const { lines: next, left } = applyTo(lines, pieces, purpose, lang)
      const first = next.findIndex((l) => l.start === null)
      change(next, first === -1 ? next.length : first)
      setEditing(false)
      setAsked(0)
      toast(doneMessage(purpose, left))
    }),
  )

  const now = () => player.current?.currentTime ?? 0
  /** When the person meant to tap. */
  const tapped = () => {
    const el = player.current
    return !el || el.paused ? now() : Math.max(0, now() - (REACTION + lagOf(el)) * el.playbackRate)
  }
  const play = () => {
    player.current?.play().catch((error: DOMException) => {
      if (error.name !== 'AbortError') setProblem(true)
    })
  }
  const toggle = () => (player.current?.paused ? play() : player.current?.pause())
  const seek = (to: number) => {
    if (player.current) player.current.currentTime = Math.max(0, to)
  }

  const canPlay = !!src && !problem
  const current = lines[at]
  const startNow = () => {
    if (!current) return
    change(startAt(lines, at, tapped()), at + 1)
    setEditing(false)
  }
  const endNow = () => {
    // The line being spoken is the one before the one that is waiting.
    if (at > 0) change(endAt(lines, at - 1, tapped()))
  }
  const add = () => {
    player.current?.pause()
    const { lines: next, index } = addAt(lines, now())
    change(next, index)
    setEditing(true)
  }

  const wave = useWave(lesson.id, !!recording && canPlay)
  const [cues, sizes] = useMemo(() => {
    const drawn = lines.filter((l) => l.start !== null && l.end !== null)
    if (drawn.length === 0) return []
    return [
      drawn.map((l) => ({ start: l.start as number, end: l.end as number })),
      drawn.map((l) => l.text.length),
    ]
  }, [lines])

  const timed = lines.filter((l) => l.start !== null).length
  const allTimed = lines.length > 0 && timed === lines.length
  const spoken = lines.findLastIndex(
    (l) => l.start !== null && time >= l.start && time < (l.end ?? 0),
  )

  const room = useRef<HTMLDivElement>(null)
  const settled = useRef(false)
  /** The line to keep in view. When all are timed, that is the one being spoken. */
  const focus = current ? at : spoken
  useEffect(() => {
    const smooth = settled.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    settled.current = true
    room.current?.querySelector(`[data-line="${focus}"]`)?.scrollIntoView({
      block: editing ? 'nearest' : 'center',
      behavior: smooth ? 'smooth' : 'instant',
    })
  }, [focus, editing])
  useEffect(() => {
    if (asked > 0) room.current?.scrollTo({ top: 0 })
  }, [asked])

  // Rebuilt on every render on purpose, so these always see the current state.
  useEffect(() => {
    setBackHandler(() => {
      if (menu) setMenu(false)
      else if (editing) setEditing(false)
      else return false
      return true
    })
    return () => setBackHandler(null)
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.closest('input:not([type="range"]), textarea, select')) return
      const key = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && key === 'z') undo()
      else if (e.ctrlKey || e.metaKey || e.altKey) return
      // Space always times the line, even when a button was pressed last.
      else if (key === ' ') {
        if (current) startNow()
        else if (lines.length === 0 && canPlay) add()
      } else if (key === 'e') endNow()
      else if (key === 'p') toggle()
      else if (key === 'arrowleft') seek(now() - 2)
      else if (key === 'arrowright') seek(now() + 2)
      else if (key === 'arrowup') setAt(Math.max(0, at - 1))
      else if (key === 'arrowdown') setAt(Math.min(lines.length, at + 1))
      else if (key === 'escape' && menu) setMenu(false)
      else if (key === 'escape') setEditing(false)
      else return
      e.preventDefault()
    }
    // A focused button would also react to the space bar when it is let go.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' && (e.target as HTMLElement).closest('button')) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  })

  const exportFile = async () => {
    if (timed === 0) throw new Error('No line is timed yet.')
    const name = fileName(lesson.title) || 'subtitles'
    await saveFile(`${name}.${lang}.srt`, toSrt(lines), 'application/x-subrip')
    const left = lines.length - timed
    if (left > 0) toast(`Saved without ${left} ${left === 1 ? 'line' : 'lines'} not timed yet`)
  }

  const lessonAddress = `#/${video ? 'watch' : 'read'}/${lesson.id}`
  // Without text there is nothing to read, so a recording's lesson would be an empty page.
  const empty = !video && !lines.some((line) => line.text.trim())
  return (
    <main className="watch maker">
      <header className="reader-head">
        <a
          className="round quiet"
          href={empty ? '#/library' : lessonAddress}
          aria-label={empty ? 'Back to the library' : 'Back to the lesson'}
        >
          <Icon name="back" />
        </a>
        <div className="maker-title">
          <h1>Subtitles</h1>
          {lines.length > 0 && (
            <p className="hint">
              {timed} of {lines.length} timed
            </p>
          )}
        </div>
        <button
          type="button"
          className="round quiet"
          aria-label="Undo"
          title="Undo"
          disabled={past.current.length === 0}
          onClick={undo}
        >
          <Icon name="undo" />
        </button>
        <HeadMenu label="More" button={<Icon name="more" />} open={menu} onOpen={setMenu}>
          <div className="menu-list">
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setMenu(false)
                exportFile().catch(toastError)
              }}
            >
              <Icon name="download" />
              Save as a file
            </button>
            {canListen && canPlay && allTimed && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  setMenu(false)
                  setAsked(asked + 1)
                }}
              >
                <Icon name="headphones" />
                Let Dogear do it
              </button>
            )}
          </div>
          <dl className="keys">
            {KEYS.map(([keys, does]) => (
              <div key={does}>
                <dt>
                  {keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </dt>
                <dd>{does}</dd>
              </div>
            ))}
          </dl>
        </HeadMenu>
      </header>

      <div className="stage-area">
        {src && (
          // biome-ignore lint/a11y/useMediaCaption: the captions are being made here
          <video
            ref={player}
            className={recording ? 'sound-only' : undefined}
            src={src}
            playsInline
            preload="auto"
            aria-label={recording ? 'Recording' : 'Video'}
            onClick={toggle}
            onLoadedMetadata={(e) => {
              setLength(e.currentTarget.duration)
              // Goes on where the work stopped.
              const last = lines.slice(0, at).findLast((l) => l.start !== null)
              if (at < lines.length && last) e.currentTarget.currentTime = last.start ?? 0
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onSeeked={(e) => setTime(e.currentTarget.currentTime)}
            onError={(e) => {
              const { error } = e.currentTarget
              setDetail(`${error?.code} ${error?.message}`)
              setProblem(true)
            }}
          />
        )}
        {!video && !recording && !inDropbox && <AudioElsewhere lessonId={lesson.id} />}
        {!video && (recording ? problem : !inDropbox) && (
          <NoMedia
            problem={problem}
            detail={recording ? `${kindOf(recording)}, ${detail}` : ''}
            onAudio={async () => {
              const chosen = await chooseAudio()
              if (!chosen) return
              setProblem(false)
              await attachRecording(lesson.id, chosen)
            }}
            onVideo={async () => {
              const chosen = await chooseVideo()
              if (!chosen) return
              setProblem(false)
              await attachVideo(lesson.id, chosen)
              await open()
            }}
          />
        )}
        {!canPlay && opened && (video || (inDropbox && !recording)) && (
          <Missing
            lessonId={lesson.id}
            video={video}
            reason={problem ? 'problem' : opened === 'ask' ? 'ask' : 'gone'}
            onOpen={() => {
              setProblem(false)
              open().catch(toastError)
            }}
          />
        )}
      </div>

      <div className="room" ref={room}>
        {canPlay && (
          <Automatic
            lesson={lesson}
            hasText={lines.some((l) => l.text.trim())}
            needed={!allTimed}
            asked={asked}
            onStart={async () => {
              player.current?.pause()
              await save()
            }}
          />
        )}
        <ol className="maker-lines">
          {lines.map((line, i) => (
            <li
              key={line.id}
              className="line"
              data-line={i}
              aria-current={i === at ? 'true' : undefined}
              data-spoken={i === spoken || undefined}
            >
              <button
                type="button"
                className="quiet pick"
                aria-expanded={i === at && editing}
                aria-label={i === at && editing ? 'Close this line' : undefined}
                onClick={() => {
                  setEditing(i !== at || !editing)
                  setAt(i)
                  if (line.start !== null && i !== at) seek(line.start)
                }}
              >
                <span className="when">
                  {line.start === null ? 'Not timed' : precise(line.start)}
                </span>
                {i === at && editing ? (
                  <Icon name="check" />
                ) : (
                  <span lang={lang} dir="auto" className="what">
                    {line.text || '…'}
                  </span>
                )}
              </button>
              {i === at - 1 && canPlay && !editing && line.start !== null && !line.ended && (
                <button type="button" className="soft ends-now" onClick={endNow}>
                  Ends now
                </button>
              )}
              {i === at && editing && (
                <LineEditor
                  key={line.id}
                  line={line}
                  lang={lang}
                  canPlay={canPlay}
                  isLast={i === lines.length - 1}
                  onText={(text) => change(lines.map((l, j) => (j === i ? { ...l, text } : l)))}
                  onStart={(to) => change(startAt(lines, i, to))}
                  onEnd={(to) => change(endAt(lines, i, to))}
                  onPlay={() => {
                    seek(line.start ?? 0)
                    play()
                  }}
                  now={now}
                  onSplit={(cut) => change(splitLine(lines, i, cut))}
                  onJoin={() => change(joinNext(lines, i, lang))}
                  onShift={() => {
                    if (line.start === null) return
                    change(shiftAll(lines, now() - line.start))
                    toast('All lines moved along')
                  }}
                  onRemove={() => {
                    setEditing(false)
                    change(lines.toSpliced(i, 1))
                  }}
                />
              )}
            </li>
          ))}
        </ol>
      </div>

      {canPlay && (
        <section className="desk maker-desk" aria-label="Player" onMouseDown={keepTyping}>
          <Track
            time={time}
            length={length}
            wave={recording ? wave : null}
            cues={cues}
            sizes={sizes}
            onSeek={seek}
          />
          <p className="times">
            <span>{clock(time)}</span>
            <span className="sr-only"> / </span>
            <span>{clock(length)}</span>
          </p>
          {editing ? null : current ? (
            <button type="button" className="leaf tap-now" onClick={startNow}>
              <small>This line starts now</small>
              <span className="next-line" lang={lang} dir="auto">
                {current.text || '…'}
              </span>
            </button>
          ) : lines.length === 0 ? (
            <button type="button" className="leaf tap-now" onClick={add}>
              <small>Press play, and when someone speaks</small>
              <span className="next-line">Add a line</span>
            </button>
          ) : (
            <a className="leaf tap-now" href={lessonAddress}>
              <small>Every line is timed. Tap one to change it.</small>
              <span className="next-line">Done</span>
            </a>
          )}
          <Speed
            value={rate}
            onChange={(next) => {
              setRate(next)
              if (player.current) setSpeed(player.current, next)
            }}
          />
          <div className="deck-main">
            <button
              type="button"
              className="round quiet"
              aria-label="Back 2 seconds"
              title="Back 2 seconds"
              onClick={() => seek(now() - 2)}
            >
              <Icon name="back2" />
            </button>
            <button
              type="button"
              className="leaf"
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={toggle}
            >
              <Icon name={playing ? 'pause' : 'play'} />
            </button>
            <button
              type="button"
              className="round quiet"
              aria-label="Forward 2 seconds"
              title="Forward 2 seconds"
              onClick={() => seek(now() + 2)}
            >
              <Icon name="forward2" />
            </button>
          </div>
          {lines.length > 0 ? (
            <button
              type="button"
              className="round quiet"
              aria-label="Add a line here"
              title="Add a line here"
              onClick={add}
            >
              <Icon name="plus" />
            </button>
          ) : (
            <span />
          )}
        </section>
      )}
    </main>
  )
}

const KEYS: [string[], string][] = [
  [['Space'], 'This line starts now'],
  [['E'], 'The line before ends now'],
  [['P'], 'Play or pause'],
  [['←', '→'], '2 seconds back or forward'],
  [['↑', '↓'], 'Choose a line'],
  [['Ctrl', 'Z'], 'Undo'],
]

/** On a phone, a button would close the keyboard, and everything would move under the finger. */
function keepTyping(e: React.MouseEvent) {
  const onButton = (e.target as HTMLElement).closest('button')
  if (onButton && window.matchMedia('(pointer: coarse)').matches) e.preventDefault()
}

const kindOf = ({ type, size }: Blob) => `${type || 'unknown type'}, ${megabytes(size)}`

/** Shown when there is nothing to play yet, or the recording can't be played. */
function NoMedia(props: {
  problem: boolean
  detail: string
  onAudio: () => Promise<void>
  onVideo: () => Promise<void>
}) {
  return (
    <div className="missing">
      <p>
        {props.problem
          ? "Dogear can't play this recording here. MP3 and M4A files work almost everywhere."
          : "This lesson's audio or video isn't on this device. Choose it to time the lines."}
      </p>
      {props.problem && props.detail && (
        <details>
          <summary>Details</summary>
          <code>{props.detail}</code>
        </details>
      )}
      <div className="panel-row">
        <button type="button" onClick={() => props.onAudio().catch(toastError)}>
          <Icon name="sound" />
          Choose audio
        </button>
        <button type="button" onClick={() => props.onVideo().catch(toastError)}>
          <Icon name="video" />
          Choose a video
        </button>
      </div>
    </div>
  )
}

/** With tenths of a second, since that is what is being set here. */
const precise = (time: number) => `${clock(time)}.${Math.floor((time % 1) * 10)}`

const NUDGE = 0.1

function LineEditor(props: {
  line: Line
  lang: string
  canPlay: boolean
  isLast: boolean
  now: () => number
  onText: (text: string) => void
  onStart: (time: number) => void
  onEnd: (time: number) => void
  onPlay: () => void
  onSplit: (at: number) => void
  onJoin: () => void
  onShift: () => void
  onRemove: () => void
}) {
  const { line, lang, canPlay, now } = props
  const field = useRef<HTMLTextAreaElement>(null)
  /** Where the text cursor was, since pressing a button takes it away. */
  const [cursor, setCursor] = useState(0)
  const isNew = useRef(line.text === '')
  const [more, setMore] = useState(false)
  const tools = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (more) tools.current?.scrollIntoView({ block: 'nearest' })
  }, [more])

  useEffect(() => {
    if (isNew.current) field.current?.focus()
  }, [])

  const act = (name: string, hint: string, run: () => void, disabled = false) => (
    <button
      type="button"
      className="quiet"
      disabled={disabled}
      onClick={() => {
        setMore(false)
        run()
      }}
    >
      <span>
        {name}
        {hint && <small>{hint}</small>}
      </span>
    </button>
  )
  const canSplit = !!line.text.slice(0, cursor).trim() && !!line.text.slice(cursor).trim()
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only keeps the keyboard of a phone open
    <div className="line-editor" onMouseDown={keepTyping}>
      <textarea
        ref={field}
        lang={lang}
        dir={language(lang).rtl ? 'rtl' : 'ltr'}
        rows={2}
        aria-label="Text of the line"
        placeholder="Type what is said"
        value={line.text}
        onChange={(e) => {
          props.onText(e.target.value.replaceAll('\n', ' '))
          setCursor(e.target.selectionStart)
        }}
        onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault()
            e.currentTarget.blur()
          }
        }}
      />
      <div className="nudges">
        {line.start !== null && line.end !== null && (
          <>
            {canPlay && (
              <button
                type="button"
                className="round soft"
                aria-label="Play this line"
                title="Play this line"
                onClick={props.onPlay}
              >
                <Icon name="play" />
              </button>
            )}
            <Nudge name="Start" time={line.start} onChange={props.onStart} />
            <Nudge name="End" time={line.end} onChange={props.onEnd} />
          </>
        )}
        <button
          type="button"
          className="round quiet"
          aria-label="More for this line"
          title="More for this line"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          <Icon name="more" />
        </button>
      </div>
      {more && (
        <div className="menu-list" ref={tools}>
          {canPlay && act('Start here', 'Where the player is now', () => props.onStart(now()))}
          {canPlay &&
            line.start !== null &&
            act('End here', 'Where the player is now', () => props.onEnd(now()))}
          {act(
            'Split in two',
            canSplit ? 'At the text cursor' : 'First put the text cursor where to split',
            () => props.onSplit(cursor),
            !canSplit,
          )}
          {!props.isLast && act('Join with the next line', '', props.onJoin)}
          {canPlay &&
            line.start !== null &&
            act('Move all lines', 'So that this one starts where the player is now', props.onShift)}
          {act('Delete', '', props.onRemove)}
        </div>
      )}
    </div>
  )
}

function Nudge(props: { name: string; time: number; onChange: (time: number) => void }) {
  const { name, time, onChange } = props
  return (
    <span className="nudge">
      <button
        type="button"
        aria-label={`${name} a little earlier`}
        onClick={() => onChange(time - NUDGE)}
      >
        −
      </button>
      <span>
        <span className="hint">{name}</span>
        <output>{precise(time)}</output>
      </span>
      <button
        type="button"
        aria-label={`${name} a little later`}
        onClick={() => onChange(time + NUDGE)}
      >
        +
      </button>
    </span>
  )
}
