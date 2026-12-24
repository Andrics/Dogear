import { describe, expect, it } from 'vitest'
import { cueAt, cueBeside } from '../../src/lib/cues'
import { parseSubtitles } from '../../src/lib/importers'
import { buildLesson } from '../../src/lib/lesson'
import {
  addAt,
  endAt,
  joinNext,
  type Line,
  linesOf,
  newLine,
  shiftAll,
  splitForSubtitles,
  splitLine,
  startAt,
  toLesson,
  toSrt,
} from '../../src/lib/subtitles'

const lines = (...texts: string[]) => texts.map((text) => newLine(text))
const times = (all: Line[]) => all.map((l) => [l.start, l.end])

describe('splitForSubtitles', () => {
  it('puts each sentence on its own line, and cuts long ones after a comma', () => {
    const long =
      'Cuando llegó a la estación de trenes de la ciudad, vio que el último tren de la noche ya se había marchado sin ella.'
    const out = splitForSubtitles(`Hola. ¿Qué tal?\n${long}`, 'es')
    expect(out.slice(0, 3)).toEqual([
      'Hola.',
      '¿Qué tal?',
      'Cuando llegó a la estación de trenes de la ciudad,',
    ])
    expect(out.every((line) => line.length <= 80)).toBe(true)
    expect(out.slice(2).join(' ')).toBe(long)
  })

  it('never cuts inside a word, with or without spaces', () => {
    const text = '私は昨日の夜に友達と一緒に新しい映画館で面白い映画を見てから家に帰りました'
    const out = splitForSubtitles(text, 'ja')
    expect(out.length).toBeGreaterThan(1)
    expect(out.join('')).toBe(text)
    expect(out.every((line) => line.length <= 26)).toBe(true)
  })
})

describe('timing by tapping', () => {
  it('ends each line when the next one starts', () => {
    let all = lines('uno', 'dos', 'tres')
    all = startAt(all, 0, 1)
    all = startAt(all, 1, 2.5)
    all = startAt(all, 2, 4)
    expect(times(all)).toEqual([
      [1, 2.5],
      [2.5, 4],
      [4, 5.5],
    ])
  })

  it('leaves a pause where the person ended a line, and after a long silence', () => {
    let all = lines('uno', 'dos', 'tres')
    all = endAt(startAt(all, 0, 1), 0, 2)
    all = startAt(all, 1, 5)
    all = startAt(all, 2, 60)
    expect(times(all).slice(0, 2)).toEqual([
      [1, 2],
      [5, 12],
    ])
  })

  it('does not run into a line that is already timed', () => {
    const all = [newLine('uno'), newLine('dos', 1.2, 3)]
    expect(times(startAt(all, 0, 1))[0]).toEqual([1, 1.2])
  })

  it('a line never ends before it starts', () => {
    expect(times(endAt([newLine('uno', 5, 6)], 0, 3))).toEqual([[5, 5.1]])
    expect(times(endAt(lines('uno'), 0, 3))).toEqual([[null, null]])
  })
})

describe('changing lines', () => {
  it('splits a line and its time, and joins them again', () => {
    const all = [newLine('hola amigo', 0, 9)]
    const two = splitLine(all, 0, 4)
    expect(two.map((l) => l.text)).toEqual(['hola', 'amigo'])
    expect(times(two)).toEqual([
      [0, 4],
      [4, 9],
    ])
    const [one] = joinNext(two, 0, 'es')
    expect(one).toMatchObject({ text: 'hola amigo', start: 0, end: 9 })
    expect(splitLine(all, 0, 0)).toBe(all)
  })

  it('adds a line in its place', () => {
    const { lines: all, index } = addAt([newLine('uno', 1, 4), newLine('tres', 8, 9)], 3)
    expect(index).toBe(1)
    expect(times(all)).toEqual([
      [1, 3],
      [3, 4.5],
      [8, 9],
    ])
  })

  it('moves all timed lines, never before the beginning', () => {
    const all = [newLine('uno', 1, 2), newLine('dos'), newLine('tres', 5, 6)]
    expect(times(shiftAll(all, -2))).toEqual([
      [0, 0.1],
      [null, null],
      [3, 4],
    ])
  })
})

describe('storing', () => {
  it('keeps work in progress, and never shows a line that is not timed', () => {
    const all = [newLine('Uno.', 1, 2), newLine('Dos.'), newLine('  ', 3, 4)]
    const stored = toLesson(all)
    const lesson = buildLesson({ title: 'x', ...stored }, 'es')
    expect(lesson.text).toBe('Uno.\nDos.')
    expect(times(linesOf(lesson))).toEqual([
      [1, 2],
      [null, null],
    ])
    const cues = lesson.cues ?? []
    expect([0, 1.5, 9].map((t) => cueAt(cues, t))).toEqual([-1, 0, -1])
    expect([0, 1.5, 9].map((t) => cueAt(cues, t, true))).toEqual([-1, 0, 0])
    expect(cueBeside(cues, 5, -1)).toBe(1)
  })

  it('has no timing at all until a line is timed', () => {
    expect(toLesson(lines('Uno.'))).toEqual({ text: 'Uno.' })
  })

  it('writes a file that opens again with the same lines', () => {
    const all = [newLine('Dos & tres', 3661.5, 3662.25), newLine('Uno', 0.04, 2), newLine('nada')]
    const file = toSrt(all)
    expect(file).toContain('01:01:01,500 --> 01:01:02,250')
    expect(parseSubtitles(file)).toEqual({
      text: 'Uno\nDos & tres',
      cues: [
        { start: 0.04, end: 2 },
        { start: 3661.5, end: 3662.25 },
      ],
    })
  })
})
