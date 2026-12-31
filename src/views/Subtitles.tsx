import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { setBackHandler } from '../back'
import { Icon } from '../components/Icon'
import { chooseAudio } from '../components/MediaField'
import { toast, toastError } from '../components/Toast'
import { Track } from '../components/Track'
import { Missing, useOpened } from '../components/VideoSource'
import { useStoredVideo } from '../components/VideoSync'
import { WithLesson } from '../components/WithLesson'
import { db, type Lesson, type Video } from '../db'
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
import { saveFile } from '../platform'
import { lagOf, setSpeed } from '../smoothspeed'
import { stopSpeaking } from '../speech'
import { attachRecording } from '../store'
import { KEPT_OTHER, swapContent } from '../swap'
import { attachVideo, chooseVideo } from '../videos'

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
  const inDropbox = !!useStoredVideo(lesson.id)
  const player = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(0)
  const [rate, setRate] = useState(1)
  const [problem, setProblem] = useState(false)

  // The lines here are the ones that count. The lesson is only read once, and written to.
  const [lines, setLines] = useState(() => linesOf(lesson))
  /** The line that is timed next, or changed. One past the last when all are done. */
  const [at, setAt] = useState(() => {
    const first = lines.findIndex((l) => l.start === null)
    return first === -1 ? lines.length : first
  })
  const [editing, setEditing] = useState(false)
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

  const current = lines[at]
  const startNow = () => {
    if (current) change(startAt(lines, at, tapped()), at + 1)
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

  const timed = lines.filter((l) => l.start !== null).length
  const spoken = lines.findLastIndex(
    (l) => l.start !== null && time >= l.start && time < (l.end ?? 0),
  )

  const list = useRef<HTMLOListElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: opening a line makes it taller
  useEffect(() => {
    list.current?.querySelector(`[data-line="${at}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [at, editing])

  // Rebuilt on every render on purpose, so these always see the current state.
  useEffect(() => {
    setBackHandler(() => {
      if (!editing) return false
      setEditing(false)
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
      else if (key === ' ') startNow()
      else if (key === 'e') endNow()
      else if (key === 'p') toggle()
      else if (key === 'arrowleft') seek(now() - 2)
      else if (key === 'arrowright') seek(now() + 2)
      else if (key === 'arrowup') setAt(Math.max(0, at - 1))
      else if (key === 'arrowdown') setAt(Math.min(lines.length, at + 1))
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

  const canPlay = !!src && !problem
  return (
    <main className="watch maker">
      <header className="reader-head">
        <a
          className="round quiet"
          href={`#/${video ? 'watch' : 'read'}/${lesson.id}`}
          aria-label="Done"
        >
          <Icon name="back" />
        </a>
        <h1>Subtitles</h1>
        <button type="button" disabled={past.current.length === 0} onClick={undo}>
          Undo
        </button>
        <button type="button" onClick={() => exportFile().catch(toastError)}>
          Save as file
        </button>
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
            onError={() => setProblem(true)}
          />
        )}
        {!video && (recording ? problem : !inDropbox) && (
          <NoMedia
            problem={problem}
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
        {canPlay && (
          <section className="controls" aria-label="Player controls">
            <button
              type="button"
              className="leaf"
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={toggle}
            >
              <Icon name={playing ? 'pause' : 'play'} />
            </button>
            <button type="button" aria-label="Back 2 seconds" onClick={() => seek(now() - 2)}>
              −2
            </button>
            <button type="button" aria-label="Forward 2 seconds" onClick={() => seek(now() + 2)}>
              +2
            </button>
            <Track time={time} length={length} onSeek={seek} />
            <span className="time">
              {clock(time)} / {clock(length)}
            </span>
            <select
              aria-label="Speed"
              value={rate}
              onChange={(e) => {
                const next = Number(e.target.value)
                setRate(next)
                if (player.current) setSpeed(player.current, next)
              }}
            >
              {[0.5, 0.75, 1, 1.25, 1.5].map((r) => (
                <option key={r} value={r}>
                  {r}×
                </option>
              ))}
            </select>
          </section>
        )}
      </div>

      {canPlay && (
        <Automatic
          lesson={lesson}
          hasText={lines.some((l) => l.text.trim())}
          onStart={async () => {
            player.current?.pause()
            await save()
          }}
        />
      )}

      <section className="tap" aria-label="Timing">
        <p className="next-line" lang={lang} dir="auto">
          {current ? current.text || '…' : ''}
          {!current && (
            <span lang="en" className="hint">
              {lines.length === 0
                ? 'Press play, and then Add a line when someone speaks.'
                : 'Every line is timed. Pick one below to change it.'}
            </span>
          )}
        </p>
        <div className="panel-row">
          <button
            type="button"
            className="primary start-now"
            disabled={!current || !canPlay}
            onClick={startNow}
          >
            This line starts now
          </button>
          <button
            type="button"
            disabled={!canPlay || at === 0 || lines[at - 1]?.start === null}
            onClick={endNow}
          >
            Line before ends now
          </button>
          <button type="button" disabled={!canPlay} onClick={add}>
            <Icon name="plus" />
            Add a line
          </button>
          <span className="hint">
            {timed} of {lines.length} timed
          </span>
        </div>
        <p className="hint keys">
          <kbd>Space</kbd> starts now, <kbd>E</kbd> ends now, <kbd>P</kbd> play or pause,{' '}
          <kbd>←</kbd> <kbd>→</kbd> 2 seconds, <kbd>↑</kbd> <kbd>↓</kbd> choose a line.
        </p>
      </section>

      <ol className="transcript maker-lines" ref={list}>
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
              onClick={() => {
                setEditing(i !== at || !editing)
                setAt(i)
                if (line.start !== null && i !== at) seek(line.start)
              }}
            >
              <span className="when">
                {line.start === null ? 'Not timed' : precise(line.start)}
              </span>
              <span lang={lang} dir="auto" className="what">
                {line.text || '…'}
              </span>
            </button>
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
    </main>
  )
}

/** Shown when there is nothing to play yet, or the recording can't be played. */
function NoMedia(props: {
  problem: boolean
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

  useEffect(() => {
    if (isNew.current) field.current?.focus()
  }, [])

  const canSplit = !!line.text.slice(0, cursor).trim() && !!line.text.slice(cursor).trim()
  return (
    <div className="line-editor">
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
      {line.start !== null && line.end !== null && (
        <div className="nudges">
          <Nudge name="Start" time={line.start} onChange={props.onStart} />
          <Nudge name="End" time={line.end} onChange={props.onEnd} />
        </div>
      )}
      <div className="panel-row">
        <button type="button" disabled={!canPlay || line.start === null} onClick={props.onPlay}>
          <Icon name="play" />
          Play it
        </button>
        <button type="button" disabled={!canPlay} onClick={() => props.onStart(now())}>
          Start here
        </button>
        <button
          type="button"
          disabled={!canPlay || line.start === null}
          onClick={() => props.onEnd(now())}
        >
          End here
        </button>
        <button
          type="button"
          disabled={!canSplit}
          title="Put the cursor where the line should split"
          onClick={() => props.onSplit(cursor)}
        >
          Split at the cursor
        </button>
        <button type="button" disabled={props.isLast} onClick={props.onJoin}>
          Join with the next
        </button>
        <button type="button" disabled={!canPlay || line.start === null} onClick={props.onShift}>
          Start here, and move all lines along
        </button>
        <button type="button" onClick={props.onRemove}>
          Delete
        </button>
      </div>
    </div>
  )
}

function Nudge(props: { name: string; time: number; onChange: (time: number) => void }) {
  const { name, time, onChange } = props
  return (
    <span className="nudge">
      <span className="hint">{name}</span>
      <button
        type="button"
        aria-label={`${name} a little earlier`}
        onClick={() => onChange(time - NUDGE)}
      >
        −
      </button>
      <output>{precise(time)}</output>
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
