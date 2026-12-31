// Splits Japanese lessons into words with a downloaded analyser, and keeps the result, so that
// each lesson only has to be split once on a device.
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { toastError } from './components/Toast'
import { db, type Lesson, type StoredSplitter } from './db'
import { download, fetchOffer, getCatalog } from './dictionaries'
import { measure } from './lib/lesson'
import { RULES, type Word } from './lib/morphemes'
import { ENGINE } from './lib/splitpack'
import { forgetPrepared, remember, sentencesOf, type Token, tokensOf } from './lib/text'
import type { Answer, Question } from './splitter.worker'

const LANG = 'ja'
/** Lessons are split again when this changes. */
export const VERSION = `${ENGINE}/${RULES}`
/** The analyser takes around 100 MB of memory, so it goes away soon after it was needed. */
const IDLE = 20_000
/** After this many starts that never finished, most likely for lack of memory, it stays off. */
const MOST_TRIES = 2

/** The id of its download, next to those of the dictionaries. */
export const SPLITTER = `${LANG}-words`

/** What is on this device: undefined while finding out, null for nothing. */
export const useSplitter = () =>
  useLiveQuery(async () => (await db.splitters.get(LANG)) ?? null, []) as
    | StoredSplitter
    | null
    | undefined

export const isOutdated = (splitter: StoredSplitter) => splitter.engine !== ENGINE
export const isBroken = (splitter: StoredSplitter) => splitter.tries >= MOST_TRIES
export const works = (splitter: StoredSplitter | null | undefined) =>
  !!splitter && !isOutdated(splitter) && !isBroken(splitter)

export async function offeredSplitter(signal?: AbortSignal) {
  const { splitters } = await getCatalog(signal)
  return splitters?.find((s) => s.lang === LANG && s.engine === ENGINE)
}

/** Downloads the analyser. False when it was cancelled. */
export function downloadSplitter(): Promise<boolean> {
  return download(SPLITTER, async (signal, show) => {
    const offer = await offeredSplitter(signal)
    if (!offer) throw new Error("This can't be downloaded for this version of Dogear right now.")
    const data = await fetchOffer(offer, signal, show)
    stop()
    await db.transaction('rw', db.splitters, db.splitterData, async () => {
      const { lang, file, engine, size } = offer
      await db.splitterData.put({ lang, data })
      await db.splitters.put({ lang, file, engine, size, tries: 0 })
    })
  })
}

export async function removeSplitter() {
  stop()
  forgetPrepared()
  const tables = [db.splitters, db.splitterData, db.splitLessons]
  await db.transaction('rw', tables, async () => {
    for (const table of tables) await table.clear()
  })
}

export async function tryAgain() {
  await db.splitters.update(LANG, { tries: 0 })
}

/** Lets go of what belonged to lessons that are gone. */
export async function forgetSplitLessons() {
  const lessons = new Set(await db.lessons.toCollection().primaryKeys())
  const kept = await db.splitLessons.toCollection().primaryKeys()
  await db.splitLessons.bulkDelete(kept.filter((id) => !lessons.has(id)))
}

let worker: Worker | null = null
let idle: ReturnType<typeof setTimeout> | undefined
let turn: Promise<unknown> = Promise.resolve()

function stop() {
  clearTimeout(idle)
  worker?.terminate()
  worker = null
}

type Result = Exclude<Answer, { error: string }>

function ask<R extends Result>(to: Worker, question: Question): Promise<R> {
  return new Promise((resolve, reject) => {
    to.onmessage = ({ data }: MessageEvent<Answer>) =>
      'error' in data ? reject(new Error(data.error)) : resolve(data as R)
    to.onerror = (event) => reject(new Error(event.message || 'The word splitter stopped.'))
    to.postMessage(question, 'pack' in question ? [question.pack.buffer] : [])
  })
}

async function begin(): Promise<Worker> {
  const splitter = await db.splitters.get(LANG)
  const stored = await db.splitterData.get(LANG)
  if (!splitter || !stored) throw new Error('The word splitter is gone.')
  // Written down first, because running out of memory can close the whole app.
  await db.splitters.update(LANG, { tries: splitter.tries + 1 })
  const started = new Worker(new URL('./splitter.worker.ts', import.meta.url), { type: 'module' })
  worker = started
  await ask(started, { pack: stored.data })
  await db.splitters.update(LANG, { tries: 0 })
  return started
}

/** One request goes after the other. */
function request<R extends Result>(question: Question): Promise<R> {
  const mine = turn.then(async () => {
    clearTimeout(idle)
    try {
      const result = await ask<R>(worker ?? (await begin()), question)
      idle = setTimeout(stop, IDLE)
      return result
    } catch (error) {
      stop()
      throw error
    }
  })
  turn = mine.catch(() => {})
  return mine
}

/** Splits sentences into tokens. */
async function split(sentences: string[]): Promise<Token[][]> {
  const { words } = await request<{ words: Word[][] }>({ sentences })
  return words.map((w) => tokensOf(w, LANG))
}

/** The form a dictionary lists of each word. */
export async function dictionaryForms(words: string[]): Promise<Map<string, string>> {
  const { bases } = await request<{ bases: string[] }>({ forms: words })
  return new Map(words.map((word, i) => [word, bases[i] as string]))
}

/** Splits a lesson, unless that was done before, and counts its words again if needed. */
async function prepare({ id, text }: Lesson) {
  const kept = await db.splitLessons.get(id)
  const known = new Map(kept?.version === VERSION ? kept.sentences : [])
  const wanted = sentencesOf(text, LANG)
  const missing = wanted.filter((sentence) => !known.has(sentence))
  if (missing.length > 0) {
    const tokens = await split(missing)
    for (const [i, sentence] of missing.entries()) known.set(sentence, tokens[i] as Token[])
  }
  const sentences = wanted.map((s): [string, Token[]] => [s, known.get(s) as Token[]])
  remember(sentences)
  if (missing.length > 0) {
    await db.splitLessons.put({ lessonId: id, version: VERSION, sentences })
  }
  await recount(id, text, VERSION)
}

/** Splits saved sentences, so that a review can show how their words are read. */
export async function prepareSaved(texts: string[]) {
  if (!works(await db.splitters.get(LANG))) return
  const wanted = new Set(texts)
  const found: [string, Token[]][] = []
  // Most were split with their lesson. The analyser only starts for the rest.
  await db.splitLessons.each(({ version, sentences }) => {
    if (version !== VERSION) return
    for (const [text, tokens] of sentences) {
      if (wanted.delete(text.trim())) found.push([text.trim(), tokens])
    }
  })
  const missing = [...wanted]
  if (missing.length > 0) {
    const tokens = await split(missing)
    for (const [i, text] of missing.entries()) found.push([text, tokens[i] as Token[]])
  }
  remember(found)
}

/** Not an edit of the lesson, so it never outweighs reading elsewhere. */
async function recount(id: string, text: string, version: string | undefined) {
  const counts = measure(text, LANG)
  await db.transaction('rw', db.lessons, async () => {
    const now = await db.lessons.get(id)
    if (now?.text !== text || now.split === version) return
    const { split: _, ...rest } = now
    await db.lessons.put({ ...rest, ...counts, ...(version && { split: version }) })
  })
}

/** True once a lesson can be shown. When splitting fails, it's shown as it always was. */
export function usePrepared(lesson: Lesson | null | undefined): boolean {
  const splitter = useSplitter()
  const [ready, setReady] = useState('')
  const japanese = lesson?.lang === LANG
  const key = japanese && works(splitter) ? `${splitter?.file} ${lesson.id} ${lesson.text}` : ''
  const latest = useRef(lesson)
  latest.current = lesson
  useEffect(() => {
    if (!key || !latest.current) return
    let wanted = true
    prepare(latest.current)
      .catch(toastError)
      .then(() => wanted && setReady(key))
    return () => {
      wanted = false
    }
  }, [key])
  return !japanese || (splitter !== undefined && ready === key)
}

/** Brings the word counts of the library up to date, one lesson at a time. */
export function useRecount(lessons: Lesson[] | undefined) {
  const splitter = useSplitter()
  const tried = useRef(new Set<string>())
  useEffect(() => {
    if (splitter === undefined) return
    const version = works(splitter) ? VERSION : undefined
    /** Another text in the same lesson is another try. */
    const nameOf = (l: Lesson) => `${version} ${l.id} ${l.edition?.mark}`
    const next = lessons?.find(
      (l) => l.lang === LANG && l.split !== version && !tried.current.has(nameOf(l)),
    )
    if (!next) return
    // Only once each, so that one that fails isn't tried forever.
    tried.current.add(nameOf(next))
    const done = version ? prepare(next) : recount(next.id, next.text, undefined)
    done.catch(() => {})
  }, [lessons, splitter])
}
