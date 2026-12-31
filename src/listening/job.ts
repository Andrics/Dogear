// Listening to the recording of a lesson, which takes minutes. It goes on while the person is
// somewhere else in Dogear, and what comes out isn't lost when nobody is there to take it.
import { useSyncExternalStore } from 'react'
import { toast, toastError } from '../components/Toast'
import { db, type Lesson } from '../db'
import { markOf } from '../lib/edition'
import { loadHanzi } from '../lib/hanzi'
import { type Line, linesOf, newLine, toLesson } from '../lib/subtitles'
import { go } from '../router'
import { createStore } from '../store'
import { KEPT_OTHER, swapContent } from '../swap'
import { readVideo } from '../videos'
import { listen } from './listen'
import { codeFor, type ModelId } from './models'
import { ask, engine, ListeningError } from './native'
import { openSound } from './sound'
import { linesFrom, type Piece, timeLines } from './timing'

export interface Job {
  stage: 'idle' | 'downloading' | 'starting' | 'listening'
  lessonId: string
  /** Bytes while something is downloading, and seconds while listening. */
  at: number
  of: number
  problem: Error | null
}

const store = createStore<Job>({ stage: 'idle', lessonId: '', at: 0, of: 0, problem: null })
const update = (change: Partial<Job>) => store.set({ ...store.get(), ...change })
export const useJob = () => useSyncExternalStore(store.subscribe, store.get)

/** `write` makes new lines, and `time` finds when the lines that there are get spoken. */
export type Purpose = 'write' | 'time'

/** With less of a text found in the recording, they don't belong together. */
const SAME = 0.3

/** New lines from what was heard, and how many of them couldn't be timed. */
export function applyTo(lines: Line[], pieces: Piece[], purpose: Purpose, lang: string) {
  if (purpose === 'write') {
    const found = linesFrom(pieces, lang)
    if (found.length === 0) throw new Error('No speech was found in this recording.')
    return {
      lines: found.map(({ text, start, end }) => ({ ...newLine(text, start, end), ended: true })),
      left: 0,
    }
  }
  const { cues, heard } = timeLines(
    lines.map((line) => line.text),
    pieces,
  )
  if (heard < SAME) {
    throw new Error(
      "This text doesn't seem to be what is said in the recording, so nothing was changed.",
    )
  }
  return {
    lines: lines.map((line, i): Line => {
      const cue = cues[i]
      return cue ? { ...line, ...cue, ended: true } : { ...line, start: null, end: null }
    }),
    left: cues.filter((cue) => !cue).length,
  }
}

type Taker = (pieces: Piece[], purpose: Purpose) => void
/** The page where the lines of a lesson are being changed, if one is open. */
let taker: { lessonId: string; take: Taker } | null = null
export function takeResult(lessonId: string, take: Taker) {
  const mine = { lessonId, take }
  taker = mine
  return () => {
    if (taker === mine) taker = null
  }
}

export const doneMessage = (purpose: Purpose, left: number) =>
  purpose === 'write'
    ? 'Done. Check the lines as you listen, since some words will be wrong.'
    : left === 0
      ? 'Done. Every line is timed.'
      : `Done, but ${left} ${left === 1 ? "line wasn't" : "lines weren't"} found. Time ${left === 1 ? 'it' : 'them'} by tapping.`

async function keep(lesson: Lesson, pieces: Piece[], purpose: Purpose) {
  const now = await db.lessons.get(lesson.id)
  // Deleted meanwhile.
  if (!now) return
  // A text is timed as it is now. New lines replace the text that was there at the beginning.
  const { lines } = applyTo(linesOf(now), pieces, purpose, now.lang)
  const seenMark = purpose === 'time' ? markOf(now) : markOf(lesson)
  const { keptOther } = await swapContent(now, toLesson(lines), seenMark)
  toast(keptOther ? KEPT_OTHER : `The subtitles of “${now.title}” are ready`, {
    label: 'Open',
    run: () => go(`subtitles/${lesson.id}`),
  })
}

async function soundOf(lessonId: string) {
  const video = await db.videos.get(lessonId)
  if (!video) {
    const recording = await db.recordings.get(lessonId)
    if (recording) return openSound(recording.blob)
  } else {
    const source = await readVideo(video)
    if (typeof source === 'object') return openSound(source)
  }
  throw new Error("This lesson's audio or video isn't on this device.")
}

/** Written down while listening. When it's still there later, Dogear was closed or stopped. */
const TRYING = 'listeningNow'
interface Trying {
  lessonId: string
  model: ModelId
}
export async function stoppedWith(lessonId: string): Promise<ModelId | null> {
  if (store.get().stage !== 'idle') return null
  const trying = (await db.meta.get(TRYING))?.value as Trying | undefined
  return trying?.lessonId === lessonId ? trying.model : null
}

let controller: AbortController | null = null

export function cancelJob() {
  controller?.abort()
  void ask(store.get().stage === 'downloading' ? 'cancel' : 'stop').catch(() => {})
}

export interface Wanted {
  lessonId: string
  model: ModelId
  purpose: Purpose
  music: boolean
}

export async function startJob({ lessonId, model, purpose, music }: Wanted) {
  if (store.get().stage !== 'idle') return
  controller = new AbortController()
  const { signal } = controller
  update({ stage: 'starting', lessonId, at: 0, of: 0, problem: null })
  try {
    const lesson = await db.lessons.get(lessonId)
    if (!lesson) return
    // Opened first, so that nobody waits for a download that can't be used.
    const { length, parts } = await soundOf(lessonId)
    const { models } = await ask('info')
    signal.throwIfAborted()
    if (!models.includes(model)) {
      update({ stage: 'downloading' })
      await ask('download', { model }, ({ received, total }) => update({ at: received, of: total }))
    }
    signal.throwIfAborted()
    update({ stage: 'starting', at: 0, of: length })
    if (lesson.lang === 'zh') await loadHanzi()
    await db.meta.put({ key: TRYING, value: { lessonId, model } satisfies Trying })
    await ask('start', { model, lang: codeFor(lesson.lang) })
    signal.throwIfAborted()
    update({ stage: 'listening' })
    const pieces = await listen(parts, engine, {
      lang: lesson.lang,
      music,
      signal,
      onProgress: (at) => update({ at: Math.min(at, length) }),
    })
    if (taker?.lessonId === lessonId) taker.take(pieces, purpose)
    else await keep(lesson, pieces, purpose)
  } catch (error) {
    if (signal.aborted || (error instanceof ListeningError && error.problem === 'cancelled')) return
    const problem = error instanceof Error ? error : new ListeningError('failed', String(error))
    update({ problem })
    if (taker?.lessonId !== lessonId) toastError(problem)
  } finally {
    controller = null
    await ask('stop').catch(() => {})
    await db.meta.delete(TRYING).catch(() => {})
    update({ stage: 'idle' })
  }
}
