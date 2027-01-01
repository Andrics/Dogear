// Turning what a model heard into timed lines, and finding when the lines of a text are spoken.
import { foldHanzi } from '../lib/hanzi.ts'
import type { Cue } from '../lib/importers.ts'
import { language } from '../lib/languages.ts'
import { splitForSubtitles } from '../lib/subtitles.ts'

/** A stretch of speech, or a part of one, and what was heard in it. Times are in seconds. */
export interface Piece {
  text: string
  start: number
  end: number
  /** Nothing before this belongs to the same sentence. */
  apart?: boolean
  /** Goes on right where the piece before it stops, even inside a word. */
  joined?: boolean
}

export interface TimedLine extends Cue {
  text: string
}

const SHORTEST = 0.4
/** Written without a space before them. */
const CLOSING = /^[\p{Pe}\p{Pf},.!?;:…%、。，！？]/u

/** Models sometimes get stuck and say the same thing over and over. Twice is enough. */
export function withoutLoops(text: string): string {
  return text.replace(/(.{1,60}?)\1{3,}/gsu, (whole, part: string) =>
    // Laughter and long numbers do repeat.
    part.trim() && whole.length > 24 ? part + part : whole,
  )
}

/** Lines that are short enough to show, each with the time from its first to its last letter. */
export function linesFrom(pieces: Piece[], lang: string): TimedLine[] {
  const gap = language(lang).unspaced ? '' : ' '
  const lines: TimedLine[] = []
  let text = ''
  let starts: number[] = []
  let ends: number[] = []

  const finish = () => {
    let at = 0
    for (const line of splitForSubtitles(text, lang)) {
      // Only spaces can be missing between the lines and the text that they were cut from.
      let first = -1
      for (const character of line) {
        if (/\s/.test(character)) continue
        while (at < text.length && !text.startsWith(character, at)) at++
        if (first < 0) first = at
        at += character.length
      }
      if (first < 0 || !/[\p{L}\p{N}]/u.test(line)) continue
      const start = starts[first] ?? lines.at(-1)?.end ?? 0
      lines.push({ text: line, start, end: ends[at - 1] ?? start })
    }
    text = ''
    starts = []
    ends = []
  }

  for (const piece of pieces) {
    const words = piece.text.replace(/\s+/g, ' ')
    if (piece.apart) finish()
    const joined =
      piece.joined || /^\s/.test(words) || CLOSING.test(words) || /\s$/.test(text) || !text
    const added = (joined ? '' : gap) + (text ? words : words.trimStart())
    for (let i = 0; i < added.length; i++) {
      const long = piece.end - piece.start
      starts.push(piece.start + (long * i) / added.length)
      ends.push(piece.start + (long * (i + 1)) / added.length)
    }
    text += added
  }
  finish()
  return tidy(lines)
}

/** Every line takes a moment, and none starts before the one above it. */
function tidy(lines: TimedLine[]): TimedLine[] {
  for (const [i, line] of lines.entries()) {
    const next = lines[i + 1]
    line.start = Math.max(line.start, lines[i - 1]?.start ?? 0)
    line.end = Math.max(line.end, line.start + SHORTEST)
    if (next && next.start > line.start) line.end = Math.min(line.end, next.start)
  }
  return lines
}

/** Letters to compare by, so that accents, capitals and ways of writing don't matter. */
export function plain(character: string): string {
  return foldHanzi(character)
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60))
}

type Pair = [a: number, b: number]
/** Larger gaps are cut up by what is the same on both sides first. */
const MOST_CELLS = 4_000_000

/** Pairs of the same letters in two texts, in order, as many as fit together. */
export function matchLetters(a: string[], b: string[]): Pair[] {
  const pairs: Pair[] = []
  between(a, b, 0, a.length, 0, b.length, [16, 10, 6, 4], pairs)
  return pairs
}

function between(
  a: string[],
  b: string[],
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  sizes: number[],
  out: Pair[],
) {
  const rows = a1 - a0
  const columns = b1 - b0
  if (rows <= 0 || columns <= 0) return
  if (rows * columns <= MOST_CELLS) {
    byTable(a, b, a0, a1, b0, b1, out)
    return
  }
  const [size, ...smaller] = sizes
  // Nothing alike in a very long stretch, so there is nothing to go by.
  if (!size) return
  let [i, j] = [a0, b0]
  for (const [x, y] of landmarks(a, b, a0, a1, b0, b1, size)) {
    // Landmarks can overlap.
    if (x < i || y < j) continue
    between(a, b, i, x, j, y, smaller, out)
    for (let n = 0; n < size; n++) out.push([x + n, y + n])
    i = x + size
    j = y + size
  }
  between(a, b, i, a1, j, b1, smaller, out)
}

/** Runs of letters that are in both texts exactly once, in the same order in both. */
function landmarks(
  a: string[],
  b: string[],
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  size: number,
): Pair[] {
  const once = (letters: string[], from: number, to: number) => {
    const found = new Map<string, number>()
    for (let i = from; i + size <= to; i++) {
      const run = letters.slice(i, i + size).join('')
      found.set(run, found.has(run) ? -1 : i)
    }
    return found
  }
  const inB = once(b, b0, b1)
  const pairs: Pair[] = []
  for (const [run, i] of once(a, a0, a1)) {
    const j = inB.get(run) ?? -1
    if (i >= 0 && j >= 0) pairs.push([i, j])
  }
  // The longest row of pairs that goes forward in both texts.
  const tails: number[] = []
  const before = new Array<number>(pairs.length).fill(-1)
  for (const [n, [, j]] of pairs.entries()) {
    let [low, high] = [0, tails.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if ((pairs[tails[middle] as number] as Pair)[1] < j) low = middle + 1
      else high = middle
    }
    if (low > 0) before[n] = tails[low - 1] as number
    tails[low] = n
  }
  const row: Pair[] = []
  for (let n = tails.at(-1) ?? -1; n >= 0; n = before[n] as number) row.push(pairs[n] as Pair)
  return row.reverse()
}

const [DIAGONAL, UP, LEFT] = [0, 1, 2]

function byTable(
  a: string[],
  b: string[],
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  out: Pair[],
) {
  const rows = a1 - a0
  const columns = b1 - b0
  const way = new Uint8Array((rows + 1) * (columns + 1))
  // Letters in a row count for more, so that a word isn't put together from all over the place.
  let last = new Int32Array(columns + 1)
  let row = new Int32Array(columns + 1)
  for (let j = 1; j <= columns; j++) way[j] = LEFT
  for (let i = 1; i <= rows; i++) {
    row[0] = 0
    way[i * (columns + 1)] = UP
    for (let j = 1; j <= columns; j++) {
      const x = a0 + i - 1
      const y = b0 + j - 1
      let best = last[j] as number
      let from = UP
      if ((row[j - 1] as number) > best) {
        best = row[j - 1] as number
        from = LEFT
      }
      if (a[x] === b[y]) {
        const run = x > a0 && y > b0 && a[x - 1] === b[y - 1] ? 3 : 1
        const score = (last[j - 1] as number) + run
        if (score >= best) {
          best = score
          from = DIAGONAL
        }
      }
      row[j] = best
      way[i * (columns + 1) + j] = from
    }
    ;[last, row] = [row, last]
  }
  const found: Pair[] = []
  let [i, j] = [rows, columns]
  while (i > 0 && j > 0) {
    const from = way[i * (columns + 1) + j]
    if (from === DIAGONAL) {
      i--
      j--
      if (a[a0 + i] === b[b0 + j]) found.push([a0 + i, b0 + j])
    } else if (from === UP) i--
    else j--
  }
  for (const pair of found.reverse()) out.push(pair)
}

interface Letter {
  start: number
  end: number
}

function lettersOf(pieces: Piece[]) {
  const letters: string[] = []
  const times: Letter[] = []
  for (const { text, start, end } of pieces) {
    const all = [...text].flatMap((c) => [...plain(c)])
    const long = (end - start) / Math.max(1, all.length)
    for (const [i, letter] of all.entries()) {
      letters.push(letter)
      times.push({ start: start + long * i, end: start + long * (i + 1) })
    }
  }
  return { letters, times }
}

/** A silence longer than this inside a line means that some of its letters were matched elsewhere. */
const BREAK = 4
/** With fewer of its letters heard, a line may just look like something else. */
const ENOUGH = 0.4
/** Letters in a second. Nobody reads faster. */
const FASTEST = 35

export interface Found {
  /** Null for a line that isn't in the recording, or couldn't be told apart. */
  cues: (Cue | null)[]
  /** How much of the text was heard, from 0 to 1. */
  heard: number
}

/** Finds when each line of a text is spoken. */
export function timeLines(lines: string[], pieces: Piece[]): Found {
  const said = lettersOf(pieces)
  const text: string[] = []
  const spans = lines.map((line) => {
    const from = text.length
    for (const character of line) text.push(...plain(character))
    return [from, text.length] as const
  })
  const matches = new Int32Array(text.length).fill(-1)
  for (const [i, j] of matchLetters(text, said.letters)) matches[i] = j

  let heard = 0
  const cues = spans.map(([from, to]): Cue | null => {
    /** Matched letters, in groups with a silence between them. */
    const groups: Pair[][] = []
    for (let i = from; i < to; i++) {
      const j = matches[i] as number
      if (j < 0) continue
      const before = groups.at(-1)?.at(-1)
      const silence = before
        ? (said.times[j] as Letter).start - (said.times[before[1]] as Letter).end
        : 0
      if (!before || silence > BREAK) groups.push([[i, j]])
      else groups.at(-1)?.push([i, j])
    }
    const group = groups.reduce<Pair[]>((most, g) => (g.length > most.length ? g : most), [])
    if (group.length < Math.max(1, (to - from) * ENOUGH)) return null
    heard += group.length
    const [first, last] = [group[0] as Pair, group.at(-1) as Pair]
    const begin = said.times[first[1]] as Letter
    const finish = said.times[last[1]] as Letter
    // Letters at the edges that were heard wrong still took their time.
    const each = Math.min(0.3, (finish.end - begin.start) / Math.max(1, last[0] - first[0] + 1))
    const free = (j: number) => said.times[j]
    const earliest = free(first[1] - (first[0] - from))?.start ?? 0
    const latest = free(last[1] + (to - 1 - last[0]))?.end ?? Number.POSITIVE_INFINITY
    return {
      start: Math.max(0, earliest, begin.start - each * (first[0] - from)),
      end: Math.min(latest, finish.end + each * (to - 1 - last[0])),
    }
  })
  fillIn(cues, spans)
  settle(cues)
  return { cues, heard: heard / Math.max(1, text.length) }
}

/** Lines that weren't understood get the time that is left between those around them. */
function fillIn(cues: (Cue | null)[], spans: (readonly [number, number])[]) {
  for (let i = 0; i < cues.length; i++) {
    if (cues[i]) continue
    let to = i
    while (to < cues.length && !cues[to]) to++
    const start = cues[i - 1]?.end
    const end = cues[to]?.start
    const size = (spans[to - 1]?.[1] ?? 0) - (spans[i]?.[0] ?? 0)
    if (start !== undefined && end !== undefined && size > 0 && (end - start) * FASTEST > size) {
      let at = start
      for (let n = i; n < to; n++) {
        const [a, b] = spans[n] as readonly [number, number]
        const long = Math.min((end - start) * ((b - a) / size), (b - a) / 5 + 1)
        cues[n] = { start: at, end: at + long }
        at += (end - start) * ((b - a) / size)
      }
    }
    i = to
  }
}

function settle(cues: (Cue | null)[]) {
  let before: Cue | null = null
  for (const cue of cues) {
    if (!cue) continue
    if (before) {
      cue.start = Math.max(cue.start, before.start)
      if (before.end > cue.start) before.end = Math.max(cue.start, before.start + 0.1)
    }
    cue.end = Math.max(cue.end, cue.start + SHORTEST)
    before = cue
  }
}
