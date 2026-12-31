import type { Cue } from './importers'
import { language } from './languages'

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

/**
 * How much is said in each equal part of a recording, from 0 for silence to 1. Taken from the
 * lines and how long their text is, so the sound itself never has to be read.
 */
export function loudness(cues: Cue[], sizes: number[], length: number, parts: number): number[] {
  const said = new Array<number>(parts).fill(0)
  const part = length / parts
  for (const [i, { start, end }] of cues.entries()) {
    // Lines that aren't timed yet have a start below zero.
    if (start < 0 || end <= start) continue
    const speed = (sizes[i] ?? 0) / (end - start)
    for (let p = Math.floor(start / part); p < parts && p * part < end; p++) {
      const shared = Math.min(end, (p + 1) * part) - Math.max(start, p * part)
      said[p] = (said[p] ?? 0) + (speed * Math.max(0, shared)) / part
    }
  }
  const most = Math.max(...said)
  // The root keeps one hurried line from flattening all the others.
  return said.map((n) => (most > 0 ? Math.sqrt(n / most) : 0))
}

/** A longer stretch is no longer about one sentence. */
const LONGEST = 30

/** When a sentence is spoken, from the first to the last line it's in. Each line has its cue. */
export function spokenAt(
  { text, cues, lang }: { text: string; cues?: Cue[]; lang: string },
  sentence: string,
): Cue | null {
  if (!cues || !sentence) return null
  const gap = language(lang).unspaced ? '' : ' '
  const lines = text.split('\n').filter(Boolean)
  const from = lines.join(gap).indexOf(sentence)
  if (from < 0) return null
  const to = from + sentence.length
  let at = 0
  const spoken = lines.flatMap((line, i) => {
    const start = at
    at += line.length + gap.length
    return start < to && start + line.length > from ? [cues[i]] : []
  })
  // Lines that aren't timed yet have a start below zero.
  if (!spoken.every((cue) => cue && cue.start >= 0)) return null
  const start = Math.min(...spoken.map((cue) => (cue as Cue).start))
  const end = Math.max(...spoken.map((cue) => (cue as Cue).end))
  return end > start && end - start <= LONGEST ? { start, end } : null
}

export function clock(seconds: number): string {
  const s = Math.floor(seconds || 0)
  const h = Math.floor(s / 3600)
  const m = Math.floor(s / 60) % 60
  const rest = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}
