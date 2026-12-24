import type { Cue } from './importers'

/**
 * The line being spoken at a moment, or -1. When lines overlap, the one that started last.
 * With `linger`, a line stays until the next one starts.
 */
export function cueAt(cues: Cue[], time: number, linger = false): number {
  let found = -1
  for (const [i, cue] of cues.entries()) {
    // Lines that aren't timed yet have a start below zero.
    if (cue.start < 0 || time < cue.start || !(linger || time < cue.end)) continue
    if (found === -1 || cue.start >= (cues[found] as Cue).start) found = i
  }
  return found
}

/**
 * Where to go for the line before or after a moment. Going back shortly after a line
 * started goes to the one before it, and otherwise to the start of that line.
 */
export function cueBeside(cues: Cue[], time: number, by: 1 | -1): number {
  const starts = cues.flatMap((c) => (c.start < 0 ? [] : [c.start])).toSorted((a, b) => a - b)
  if (by === 1) return starts.find((start) => start > time + 0.05) ?? time
  return starts.findLast((start) => start < time - 1) ?? 0
}

export function clock(seconds: number): string {
  const s = Math.floor(seconds || 0)
  const h = Math.floor(s / 3600)
  const m = Math.floor(s / 60) % 60
  const rest = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}
