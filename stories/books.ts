// Puts the text of a classic book together with what was heard in its recording.
import type { Cue } from '../src/lib/importers.ts'
import { parseText } from '../src/lib/text.ts'
import { matchLetters, type Piece, plain, timeLines } from '../src/listening/timing.ts'

/** A book in books.json. The author died more than 70 years ago, which the tests check. */
export interface BookSource {
  lang: string
  id: string
  title: string
  english: string
  author: string
  died: number
  year: number
  /** As they are called at LibriVox. */
  reader: string
  /** Of the chapters, where LibriVox has none that will do. `{n}` is the number. */
  titles?: string | string[]
  /** Its name at the Internet Archive. */
  archive: string
  /** One of these says where the text is. */
  gutenberg?: number
  aozora?: string
  /** Names of pages, or the beginning that they share, and the first and last number. */
  wikisource?: { pages?: string[]; range?: [string, number, number] }
}

export interface Sound {
  file: string
  title: string
  size: number
  seconds: number
}

/** When it starts and ends in the recording, and what is read. */
export type Spoken = [start: number, end: number, text: string]

export interface MatchedBook {
  /** `place` counts from 1, and chapters that don't fit their recording are missing. */
  chapters: (Sound & { place: number; paragraphs: Spoken[][] })[]
}

interface Line {
  text: string
  /** Which paragraph it is from. */
  paragraph: number
}

/** Chapters with less of their text found in the recording are left out. */
const ENOUGH = 0.6
/** More lines in a row that can't be found were probably not read. */
const SKIPPED = 8

const lettersOf = (text: string) => [...text].flatMap((c) => [...plain(c)])

/** Which recording each line is read in, or -1. Most of its letters have to be in there. */
export function placeLines(lines: string[], heard: Piece[][]): number[] {
  const said: string[] = []
  const from: number[] = []
  for (const [i, pieces] of heard.entries()) {
    for (const { text } of pieces) {
      for (const letter of lettersOf(text)) {
        said.push(letter)
        from.push(i)
      }
    }
  }
  const text: string[] = []
  const lineOf: number[] = []
  for (const [i, line] of lines.entries()) {
    for (const letter of lettersOf(line)) {
      text.push(letter)
      lineOf.push(i)
    }
  }
  const sizes = new Array<number>(lines.length).fill(0)
  for (const i of lineOf) sizes[i] = (sizes[i] as number) + 1
  const votes = lines.map(() => new Map<number, number>())
  for (const [a, b] of matchLetters(text, said)) {
    const vote = votes[lineOf[a] as number] as Map<number, number>
    const place = from[b] as number
    vote.set(place, (vote.get(place) ?? 0) + 1)
  }
  return votes.map((vote, i) => {
    const [place, count] = [...vote].reduce((best, v) => (v[1] > best[1] ? v : best), [-1, 0])
    return count >= (sizes[i] as number) * 0.5 ? place : -1
  })
}

/**
 * The first and one past the last line of each recording: the stretch with the most text that
 * was heard there and the least that wasn't. So a table of contents before a chapter stays out.
 */
export function rangesOf(
  places: number[],
  count: number,
  sizes: number[] = places.map(() => 1),
): [number, number][] {
  return Array.from({ length: count }, (_, place) => {
    let best: [number, number] = [0, 0]
    let most = 0
    let from = 0
    let sum = 0
    for (const [i, size] of sizes.entries()) {
      if (sum <= 0) {
        sum = 0
        from = i
      }
      sum += places[i] === place ? size : -size
      if (sum >= most && sum > 0) {
        most = sum
        best = [from, i + 1]
      }
    }
    return best
  })
}

/** Gives a few lines that weren't recognised to the chapter before, up to the next heading. */
export function shareGaps(ranges: [number, number][], texts: string[]): [number, number][] {
  const out = ranges.map(([from, to]): [number, number] => [from, to])
  for (const [i, range] of out.entries()) {
    const next = out[i + 1]
    const gap = (next?.[0] ?? texts.length) - range[1]
    if (range[1] === 0 || gap <= 0 || gap > SKIPPED) continue
    const heading = texts.slice(range[1], range[1] + gap).findIndex(isHeading)
    const to = range[1] + (heading < 0 ? gap : heading)
    range[1] = to
    if (next) next[0] = to
  }
  return out
}

const round = (n: number) => Math.round(n * 100) / 100

export function matchBook(
  { lang }: Pick<BookSource, 'lang'>,
  paragraphs: string[],
  sounds: Sound[],
  heard: Piece[][],
): { file: MatchedBook; report: string[] } {
  const lines: Line[] = paragraphs.flatMap((text, paragraph) =>
    parseText(text, lang).flatMap(({ sentences }) =>
      sentences.map((s) => ({ text: s.text, paragraph })),
    ),
  )
  const texts = lines.map(({ text }) => text)
  const places = placeLines(texts, heard)
  const ranges = shareGaps(
    rangesOf(
      places,
      sounds.length,
      texts.map((text) => text.length),
    ),
    texts,
  )
  const report: string[] = []
  const chapters: MatchedBook['chapters'] = []
  for (const [i, sound] of sounds.entries()) {
    const [from, to] = ranges[i] as [number, number]
    // Whole paragraphs that weren't heard are notes, which nobody reads aloud.
    const lengths = new Map<number, number>()
    for (let n = from; n < to; n++) {
      const { text, paragraph } = lines[n] as Line
      const size = places[n] === i ? Number.POSITIVE_INFINITY : text.length
      lengths.set(paragraph, (lengths.get(paragraph) ?? 0) + size)
    }
    const mine = lines
      .slice(from, to)
      .filter(
        ({ paragraph }) =>
          (lengths.get(paragraph) as number) < 25 ||
          lengths.get(paragraph) === Number.POSITIVE_INFINITY,
      )
    const { cues, heard: share } = timeLines(
      mine.map(({ text }) => text),
      heard[i] as Piece[],
    )
    const missed = cues.filter((cue) => !cue).length
    // What was heard in the recording, to see whether the text leaves something out.
    const said = lettersOf((heard[i] as Piece[]).map((p) => p.text).join('')).length
    const written = lettersOf(mine.map(({ text }) => text).join('')).length
    const facts = `${share.toFixed(2)} heard, ${missed} of ${mine.length} lines missed, ${(written / Math.max(1, said)).toFixed(2)} of its length`
    const good = share >= ENOUGH
    report.push(
      `${good ? 'ok ' : 'BAD'} ${sound.file} "${sound.title}" ${facts}: ${mine[0]?.text.slice(0, 40)}`,
    )
    if (!good) continue
    chapters.push({
      ...sound,
      place: i + 1,
      paragraphs: groupLines(mine, settleCues(cues, sound.seconds)),
    })
  }
  return { file: { chapters: chapters.map(tidyChapter) }, report }
}

// What surrounds a text on Wikisource and Project Gutenberg, and notes of the editors.
const EXTRA =
  /^(?:↑|\[\*|End of (?:the )?Project Gutenberg|См\. также|Энциклопеди|Лаборатория Фантастики$|Википроекты|Фото, аудио и видео$|Данные$|Цитаты и афоризмы$|Примечания$|위키백과|출전: |.*저자: |\d+.*현진건$)/u
const ENDS = /^(?:fin|fine|fim|ende|einde|the end|loppu|slut|koniec|конец|τελοσ|τέλος|終|完)\W*$/iu
const NUMBERED =
  /^(?:(?:chap|cap|kap|hoofdst|luku|rozdz|глава|κεφ|第)[\p{L}ú]*\.? *)?(?:[IVXLC]+|\d+|[一二三四五六七八九十百]+)[章回]?\W*$/iu
const isHeading = (text: string) =>
  text.length < 60 &&
  !ENDS.test(text) &&
  (NUMBERED.test(text) ||
    /^(?:chapitre|cap[íi]tulo|capitolo|kapitel|hoofdstuk|luku|rozdział|глава|parte)\s\S+$/iu.test(
      text,
    ) ||
    (/^[^!?—]*\p{Lu}{2}[^!?—]*$/u.test(text) && text === text.toUpperCase()))

/** A chapter without what isn't part of the book, and without the next one's heading. */
export function tidyChapter<T extends { paragraphs: Spoken[][] }>(chapter: T): T {
  const paragraphs = chapter.paragraphs
    .filter((p) => !EXTRA.test(p.map(([, , text]) => text).join(' ')))
    .map((p) => p.map(([a, b, text]): Spoken => [a, b, text.replace(/^[🙝🙟\s]+/u, '')]))
  const last = () =>
    paragraphs
      .at(-1)
      ?.map(([, , text]) => text)
      .join(' ')
  while (paragraphs.length > 1 && isHeading(last() ?? '')) paragraphs.pop()
  return { ...chapter, paragraphs }
}

/**
 * Lines that weren't found get the moment between their neighbours, or go if many weren't read.
 * The last ones get up to three seconds each, as long as the recording goes on.
 */
export function settleCues(cues: (Cue | null)[], seconds = 0): (Cue | null)[] {
  const out = [...cues]
  for (let i = 0; i < out.length; i++) {
    if (out[i]) continue
    let to = i
    while (to < out.length && !out[to]) to++
    const start = out[i - 1]?.end ?? 0
    const last = Math.min(seconds, start + 3 * (to - i))
    const end = Math.max(start, to < out.length ? (out[to] as Cue).start : last)
    const inside = i > 0 && end > start
    if (inside && to - i <= SKIPPED) {
      const each = (end - start) / (to - i)
      for (let n = i; n < to; n++) {
        out[n] = { start: start + each * (n - i), end: start + each * (n - i + 1) }
      }
    }
    i = to
  }
  return out
}

function groupLines(lines: Line[], cues: (Cue | null)[]): Spoken[][] {
  const groups = new Map<number, Spoken[]>()
  let latest = 0
  for (const [i, { text, paragraph }] of lines.entries()) {
    const cue = cues[i]
    if (!cue) continue
    const group = groups.get(paragraph) ?? []
    latest = Math.max(latest, cue.start)
    group.push([round(latest), round(Math.max(latest, cue.end)), text])
    groups.set(paragraph, group)
  }
  return [...groups.values()]
}

const DIGITS = '〇一二三四五六七八九'
/** A number as Japanese books write it above their chapters. */
export function kanjiNumber(n: number): string {
  const part = (digit: number, unit: string) =>
    digit === 0 ? '' : (digit === 1 ? '' : DIGITS[digit]) + unit
  const [hundreds, tens, ones] = [Math.floor(n / 100), Math.floor(n / 10) % 10, n % 10]
  return part(hundreds, '百') + part(tens, '十') + (ones ? DIGITS[ones] : '')
}

/** What a chapter is called. LibriVox puts its number first, which the list shows anyway. */
export function chapterTitle({ title, titles }: BookSource, place: number, given: string): string {
  if (Array.isArray(titles)) return titles[place - 1] ?? title
  if (titles) return titles.replace('{n}', `${place}`).replace('{kanji}', kanjiNumber(place))
  const name = given
    .replace(/^(?:cap\.? )?\d+\s*[-–.:]?\s+/i, '')
    .replace(/\s+-\s+cap\.? [IVXLC]+$/i, '')
  return name.trim() || `${title} ${place}`
}
