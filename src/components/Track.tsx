import { memo, useMemo } from 'react'
import { clock, loudness } from '../lib/cues'
import type { Cue } from '../lib/importers'
import { BARS } from '../lib/wave'

const Bars = memo(function Bars({ heights }: { heights: number[] }) {
  return heights.map((height, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the bars never move
    <i key={i} style={{ height: `${Math.round(18 + 82 * height)}%` }} />
  ))
})

/**
 * The place in a recording or a video. A recording is drawn from its sound. A video, or sound
 * that can't be read, is drawn from its subtitles: tall where a lot is said, low in the pauses.
 */
export function Track(props: {
  time: number
  length: number
  /** The shape of the sound, or null when it isn't known. */
  wave?: number[] | null
  cues?: Cue[] | undefined
  /** How much is said in each line. */
  sizes?: number[] | undefined
  /** Moments with a bookmark. */
  marks?: number[]
  onSeek: (to: number) => void
}) {
  const { time, length, wave, cues, sizes, marks } = props
  const heights = useMemo(
    () => wave ?? (cues && sizes && length > 0 ? loudness(cues, sizes, length, BARS) : null),
    [wave, cues, sizes, length],
  )
  const part = (at: number) => `${Math.min(100, (100 * at) / (length || 1))}%`
  return (
    <div className="track" style={{ '--at': part(time) } as React.CSSProperties}>
      <span className={heights ? 'track-bars' : 'track-line'} aria-hidden="true">
        {heights && <Bars heights={heights} />}
      </span>
      <span className={`track-done ${heights ? 'track-bars' : 'track-line'}`} aria-hidden="true">
        {heights && <Bars heights={heights} />}
      </span>
      {marks?.map((at) => (
        <span key={at} className="track-mark" style={{ left: part(at) }} aria-hidden="true" />
      ))}
      <span className="track-head" aria-hidden="true" />
      <input
        type="range"
        aria-label="Position"
        aria-valuetext={`${clock(time)} of ${clock(length)}`}
        min={0}
        max={length || 1}
        step={0.1}
        value={time}
        onChange={(e) => props.onSeek(Number(e.target.value))}
      />
    </div>
  )
}

export function Speed(props: { value: number; onChange: (rate: number) => void }) {
  return (
    <select
      className="speed"
      aria-label="Speed"
      title="Speed"
      value={props.value}
      onChange={(e) => props.onChange(Number(e.target.value))}
    >
      {[0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5].map((rate) => (
        <option key={rate} value={rate}>
          {rate}×
        </option>
      ))}
    </select>
  )
}
