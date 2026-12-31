import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { db } from '../db'
import { clock, cueAt, cueBeside } from '../lib/cues'
import type { Cue } from '../lib/importers'
import { type Paragraph, sizeOf } from '../lib/text'
import { setSpeed } from '../smoothspeed'
import { updateSettings, useSettings } from '../store'
import { useWave } from '../waves'
import { Icon } from './Icon'
import { MiniPlayer } from './MiniPlayer'
import { toast } from './Toast'
import { Speed, Track } from './Track'

export interface RecorderHandle {
  toggle: () => void
  play: () => void
  /** Tells whether it was playing. */
  pause: () => boolean
  skip: (seconds: number) => void
  /** Goes to the line before or after this one. */
  beside: (by: 1 | -1) => void
  repeat: () => void
}

/** Plays the recording that belongs to a lesson and reports which subtitle is being spoken. */
export function Recorder(props: {
  lessonId: string
  cues: Cue[] | undefined
  paragraphs: Paragraph[]
  /** The line that reading stopped at, where the recording starts too. */
  start: number
  /** Lines with a bookmark. */
  marked: number[]
  /** Audio mode, with every control. */
  large: boolean
  onLarge: () => void
  onCue: (cue: number) => void
  onPlaying: (playing: boolean) => void
  ref?: Ref<RecorderHandle>
}) {
  const { lessonId, cues, paragraphs, onCue, onPlaying } = props
  const audio = useRef<HTMLAudioElement>(null)
  const lastCue = useRef(-1)
  /** Nothing is spoken until it has been played or moved. */
  const used = useRef(false)
  /** The line that is being repeated, or -1 before the first one. */
  const again = useRef(-1)
  const [src, setSrc] = useState<string>()
  const [playing, setPlaying] = useState(false)
  const [repeating, setRepeating] = useState(false)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(0)
  const { speechRate } = useSettings()

  useEffect(() => {
    let url = ''
    let wanted = true
    void db.recordings.get(lessonId).then((recording) => {
      if (!recording || !wanted) return
      url = URL.createObjectURL(recording.blob)
      setSrc(url)
    })
    return () => {
      wanted = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [lessonId])

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new source resets the speed
  useEffect(() => {
    if (audio.current) setSpeed(audio.current, speechRate)
  }, [speechRate, src])

  const wave = useWave(lessonId, props.large)

  const lineAt = (at: number) => cueAt(cues ?? [], at, true)

  const follow = () => {
    const el = audio.current
    if (!el || !used.current) return
    let now = el.currentTime
    const line = repeating ? cues?.[again.current] : undefined
    if (line && !el.paused && line.end > line.start && now >= line.end) {
      now = line.start
      el.currentTime = now
      setTime(now)
    }
    if (repeating && again.current === -1) again.current = lineAt(now)
    const cue = cueAt(cues ?? [], now)
    if (cue !== -1 && cue !== lastCue.current) onCue(cue)
    lastCue.current = cue
  }
  const latest = useRef(follow)
  latest.current = follow

  // The recording reports its time only four times a second, too late to repeat a line neatly.
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const step = () => {
      latest.current()
      frame = requestAnimationFrame(step)
    }
    step()
    return () => cancelAnimationFrame(frame)
  }, [playing])

  const play = () => {
    audio.current?.play().catch((error: DOMException) => {
      if (error.name !== 'AbortError') toast("This recording can't be played here.")
    })
  }
  const pause = () => {
    const was = audio.current?.paused === false
    audio.current?.pause()
    return was
  }
  const toggle = () => {
    if (!pause()) play()
  }
  const now = () => audio.current?.currentTime ?? 0
  const seek = (to: number) => {
    const el = audio.current
    if (!el) return
    used.current = true
    const place = Math.max(0, Math.min(to, el.duration || 0))
    again.current = lineAt(place)
    el.currentTime = place
    setTime(place)
  }
  const skip = (seconds: number) => seek(now() + seconds)
  const beside = (by: 1 | -1) => cues && seek(cueBeside(cues, now(), by))
  const repeat = () => {
    again.current = lineAt(now())
    setRepeating(!repeating)
  }
  useImperativeHandle(props.ref, () => ({ toggle, play, pause, skip, beside, repeat }))

  const sizes = useMemo(() => paragraphs.map(sizeOf), [paragraphs])
  const marks = useMemo(
    () => props.marked.map((line) => cues?.[line]?.start ?? -1).filter((at) => at >= 0),
    [cues, props.marked],
  )
  const repeatLabel = cues ? 'Repeat this line' : 'Repeat the recording'

  return (
    <>
      {/* biome-ignore lint/a11y/useMediaCaption: the lesson text is the caption */}
      <audio
        ref={audio}
        src={src}
        onPlay={() => {
          used.current = true
          setPlaying(true)
          onPlaying(true)
        }}
        onPause={() => {
          setPlaying(false)
          onPlaying(false)
        }}
        onEnded={() => {
          if (!repeating) return
          seek(cues?.[again.current]?.start ?? 0)
          play()
        }}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget
          setLength(el.duration)
          const from = props.start > 0 ? (cues?.[props.start]?.start ?? 0) : 0
          if (from > 0 && from < el.duration) {
            el.currentTime = from
            setTime(from)
          }
        }}
        onTimeUpdate={(e) => {
          setTime(e.currentTarget.currentTime)
          follow()
        }}
      />
      {props.large ? (
        <section className="desk" aria-label="Recording">
          <Track
            time={time}
            length={length}
            wave={wave}
            cues={cues}
            sizes={sizes}
            marks={marks}
            onSeek={seek}
          />
          <p className="times">
            <span>{clock(time)}</span>
            <span className="sr-only"> / </span>
            <span>{clock(length)}</span>
          </p>
          <div className="deck-main">
            <button
              type="button"
              className="round quiet"
              aria-label="Back 5 seconds"
              onClick={() => skip(-5)}
            >
              <Icon name="back5" />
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
              aria-label="Forward 5 seconds"
              onClick={() => skip(5)}
            >
              <Icon name="forward5" />
            </button>
          </div>
          <div className="deck-more">
            <Speed value={speechRate} onChange={(rate) => updateSettings({ speechRate: rate })} />
            <div className="deck-lines">
              {cues && (
                <button
                  type="button"
                  className="round quiet"
                  aria-label="Previous line"
                  title="Previous line"
                  onClick={() => beside(-1)}
                >
                  <Icon name="previousLine" />
                </button>
              )}
              <button
                type="button"
                className="round quiet"
                aria-label={repeatLabel}
                aria-pressed={repeating}
                title={repeatLabel}
                onClick={repeat}
              >
                <Icon name="repeat" />
              </button>
              {cues && (
                <button
                  type="button"
                  className="round quiet"
                  aria-label="Next line"
                  title="Next line"
                  onClick={() => beside(1)}
                >
                  <Icon name="nextLine" />
                </button>
              )}
            </div>
            <a
              className="round quiet"
              href={`#/subtitles/${lessonId}`}
              aria-label={cues ? 'Edit subtitles' : 'Make subtitles'}
              title={cues ? 'Edit subtitles' : 'Make subtitles'}
            >
              <Icon name="captions" />
            </a>
          </div>
        </section>
      ) : (
        <MiniPlayer
          playing={playing}
          onToggle={toggle}
          back={{ label: 'Back 5 seconds', icon: 'back5', run: () => skip(-5) }}
          forward={{ label: 'Forward 5 seconds', icon: 'forward5', run: () => skip(5) }}
          onEnlarge={props.onLarge}
        />
      )}
    </>
  )
}
