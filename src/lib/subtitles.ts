import type { Cue } from './importers'
import { language } from './languages.ts'
import { cleanText, parseText, tokenize } from './text.ts'

/** A line while its subtitles are being made. Times are in seconds. */
export interface Line {
  /** Tells lines apart while they move around. */
  id: number
  text: string
  /** Null until it is timed. */
  start: number | null
  end: number | null
  /** The end was set on purpose, so timing the next line leaves it alone. */
  ended?: boolean
}

/** How a line without timing is stored, so that work in progress can be kept and synced. */
const UNTIMED: Cue = { start: -1, end: -1 }

/** A line never stays longer than this unless it is told to. */
const LONGEST = 7
const SHORTEST = 0.1

let lastId = 0
export const newLine = (
  text: string,
  start: number | null = null,
  end: number | null = null,
): Line => ({ id: ++lastId, text, start, end })

/** About how long a line takes to read, for one whose end isn't known yet. */
function readingTime(text: string): number {
  // Characters of Chinese and Japanese say more each, so there are fewer in a second.
  const dense = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0
  return Math.min(LONGEST, Math.max(1.5, dense / 5 + (text.length - dense) / 14))
}

/** Cuts a long sentence where a comma or a space allows, and never inside a word. */
function cut(sentence: string, lang: string, longest: number): string[] {
  const out: string[] = []
  let line = ''
  let good = 0
  for (const { text } of tokenize(sentence, lang)) {
    if ((line + text).trimEnd().length > longest && line.trim()) {
      // After a comma when that leaves a fair part of the line, and otherwise right here.
      const at = good > longest * 0.35 ? good : line.length
      out.push(line.slice(0, at).trim())
      line = line.slice(at)
      good = 0
    }
    line += text
    if (/[,;:，、；：—]\s*$/.test(line)) good = line.length
  }
  if (line.trim()) out.push(line.trim())
  return out
}

/** Cuts a text into lines short enough to show under a video. */
export function splitForSubtitles(text: string, lang: string): string[] {
  const longest = language(lang).unspaced ? 26 : 80
  return parseText(text, lang).flatMap((p) =>
    p.sentences.flatMap((s) => cut(s.text, lang, longest)),
  )
}

export function linesOf(lesson: { text: string; lang: string; cues?: Cue[] }): Line[] {
  const { text, lang, cues } = lesson
  if (!cues) return splitForSubtitles(text, lang).map((line) => newLine(line))
  return text.split('\n').map((line, i) => {
    const cue = cues[i]
    if (!cue || cue.start < 0) return newLine(line)
    // An end that is exactly the guess was never set, so timing the next line may still move it.
    const guessed = Math.abs(cue.end - cue.start - readingTime(line)) < 0.001
    return { ...newLine(line, cue.start, cue.end), ended: !guessed }
  })
}

/** What to store in the lesson. Lines without text are left out. */
export function toLesson(lines: Line[]): { text: string; cues?: Cue[] } {
  const kept = lines.flatMap((l) => {
    const text = cleanText(l.text.replaceAll('\n', ' '))
    return text ? [{ ...l, text }] : []
  })
  const cues = kept.map(({ start, end }) =>
    start === null ? UNTIMED : { start, end: end ?? start + SHORTEST },
  )
  return {
    text: kept.map((l) => l.text).join('\n'),
    ...(cues.some((c) => c.start >= 0) && { cues }),
  }
}

const replace = (lines: Line[], index: number, change: Partial<Line>) =>
  lines.map((line, i) => (i === index ? { ...line, ...change } : line))

/** The line starts now, so the one before it is over by now. */
export function startAt(lines: Line[], index: number, time: number): Line[] {
  const line = lines[index]
  if (!line) return lines
  const start = Math.max(0, time)
  const next = lines.slice(index + 1).find((l) => l.start !== null && l.start > start)?.start
  const keepsEnd = line.ended && line.end !== null && line.end > start
  const end = Math.min(
    keepsEnd ? (line.end as number) : start + readingTime(line.text),
    next ?? Number.POSITIVE_INFINITY,
  )
  const out = replace(lines, index, { start, end, ...(!keepsEnd && { ended: false }) })
  const before = out[index - 1]
  if (!before || before.start === null || before.start >= start) return out
  if (before.ended && (before.end ?? 0) <= start) return out
  return replace(out, index - 1, { end: Math.min(start, before.start + LONGEST) })
}

export function endAt(lines: Line[], index: number, time: number): Line[] {
  const line = lines[index]
  if (!line || line.start === null) return lines
  return replace(lines, index, { end: Math.max(time, line.start + SHORTEST), ended: true })
}

/** Moves every timed line, so that subtitles made for another copy of a video fit this one. */
export function shiftAll(lines: Line[], by: number): Line[] {
  return lines.map((l) =>
    l.start === null || l.end === null
      ? l
      : { ...l, start: Math.max(0, l.start + by), end: Math.max(SHORTEST, l.end + by) },
  )
}

/** Splits a line in two, and its time by how much text each part has. */
export function splitLine(lines: Line[], index: number, at: number): Line[] {
  const line = lines[index]
  const first = line?.text.slice(0, at).trim()
  const second = line?.text.slice(at).trim()
  if (!line || !first || !second) return lines
  const { start, end } = line
  const middle =
    start === null || end === null
      ? null
      : start + ((end - start) * first.length) / (first.length + second.length)
  return [
    ...lines.slice(0, index),
    { ...line, text: first, end: middle },
    { ...newLine(second, middle, end), ...(line.ended && { ended: true }) },
    ...lines.slice(index + 1),
  ]
}

/** Joins a line with the one after it. */
export function joinNext(lines: Line[], index: number, lang: string): Line[] {
  const [line, next] = [lines[index], lines[index + 1]]
  if (!line || !next) return lines
  const joined: Line = {
    ...line,
    text: [line.text, next.text].filter(Boolean).join(language(lang).unspaced ? '' : ' '),
    start: line.start ?? next.start,
    end: next.end ?? line.end,
    ended: next.end === null ? !!line.ended : !!next.ended,
  }
  return [...lines.slice(0, index), joined, ...lines.slice(index + 2)]
}

/** Adds an empty line that starts now, in its place among the others. */
export function addAt(lines: Line[], time: number): { lines: Line[]; index: number } {
  const index = lines.findLastIndex((l) => l.start !== null && l.start <= time) + 1
  const start = Math.max(0, time)
  const out = lines.toSpliced(index, 0, newLine('', start, start + 2))
  return { lines: startAt(out, index, start), index }
}

function stamp(time: number): string {
  const ms = Math.round(time * 1000)
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0')
  return `${two(ms / 3_600_000)}:${two((ms / 60_000) % 60)}:${two((ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`
}

/** An SRT file, which nearly every player opens. Lines without timing are left out. */
export function toSrt(lines: Line[]): string {
  return lines
    .flatMap(({ text, start, end }) =>
      start === null || !text.trim() ? [] : [{ text, start, end }],
    )
    .sort((a, b) => a.start - b.start)
    .map(
      ({ text, start, end }, i) =>
        `${i + 1}\n${stamp(start)} --> ${stamp(end ?? start + SHORTEST)}\n${text.trim()}\n`,
    )
    .join('\n')
}
