import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { db } from '../db'
import { clock, cueAt } from '../lib/cues'
import type { Cue } from '../lib/importers'
import { updateSettings, useSettings } from '../store'
import { Icon } from './Icon'
import { toast } from './Toast'

export interface RecorderHandle {
  toggle: () => void
}

/** Plays the recording that belongs to a lesson and reports which subtitle is being spoken. */
export function Recorder(props: {
  lessonId: string
  cues: Cue[] | undefined
  onCue: (cue: number) => void
  onPlaying: (playing: boolean) => void
  ref?: Ref<RecorderHandle>
}) {
  const { lessonId, cues, onCue, onPlaying } = props
  const audio = useRef<HTMLAudioElement>(null)
  const lastCue = useRef(-1)
  const [src, setSrc] = useState<string>()
  const [playing, setPlaying] = useState(false)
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
    if (audio.current) audio.current.playbackRate = speechRate
  }, [speechRate, src])

  const toggle = () => {
    const el = audio.current
    if (!el) return
    if (el.paused) el.play().catch(() => toast("This recording can't be played here."))
    else el.pause()
  }
  useImperativeHandle(props.ref, () => ({ toggle }))

  const seek = (to: number) => {
    if (audio.current) audio.current.currentTime = Math.max(0, to)
  }

  return (
    <section className="recorder" aria-label="Recording">
      {/* biome-ignore lint/a11y/useMediaCaption: the lesson text is the caption */}
      <audio
        ref={audio}
        src={src}
        onPlay={() => {
          setPlaying(true)
          onPlaying(true)
        }}
        onPause={() => {
          setPlaying(false)
          onPlaying(false)
        }}
        onLoadedMetadata={(e) => setLength(e.currentTarget.duration)}
        onTimeUpdate={(e) => {
          const now = e.currentTarget.currentTime
          setTime(now)
          const cue = cueAt(cues ?? [], now)
          if (cue !== -1 && cue !== lastCue.current) onCue(cue)
          lastCue.current = cue
        }}
      />
      <button type="button" onClick={() => seek(time - 5)} aria-label="Back 5 seconds">
        −5
      </button>
      <button
        type="button"
        className="round primary"
        onClick={toggle}
        aria-label={playing ? 'Pause' : 'Play'}
      >
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      <button type="button" onClick={() => seek(time + 5)} aria-label="Forward 5 seconds">
        +5
      </button>
      <input
        type="range"
        aria-label="Position"
        min={0}
        max={length || 1}
        step={0.1}
        value={time}
        onChange={(e) => seek(Number(e.target.value))}
      />
      <span className="hint">
        {clock(time)} / {clock(length)}
      </span>
      <select
        aria-label="Speed"
        value={speechRate}
        onChange={(e) => updateSettings({ speechRate: Number(e.target.value) })}
      >
        {[0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5].map((rate) => (
          <option key={rate} value={rate}>
            {rate}×
          </option>
        ))}
      </select>
      <a
        className="round quiet"
        href={`#/subtitles/${lessonId}`}
        aria-label={cues ? 'Edit subtitles' : 'Make subtitles'}
        title={cues ? 'Edit subtitles' : 'Make subtitles'}
      >
        <Icon name="captions" />
      </a>
    </section>
  )
}
