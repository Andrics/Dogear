// Splits Japanese lessons into words with a downloaded analyser. The words of each lesson are kept,
// also the ones the browser finds in languages without spaces: that way a lesson is only split once
// on a device, and a new version of the app or the browser never changes it without being asked.
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { toastError } from './components/Toast'
import { db, type Lesson, type SplitLesson, type StoredSplitter } from './db'
import { download, fetchOffer, getCatalog } from './dictionaries'
import { cutsMark } from './lib/cuts'
import { language } from './lib/languages'
import { measure } from './lib/lesson'
import { RULES, type Word } from './lib/morphemes'
import { ENGINE } from './lib/splitpack'
import {
  forgetPrepared,
  remember,
  roughTokens,
  sentencesOf,
  type Token,
  tokensOf,
} from './lib/text'
import type { Answer, Question } from './splitter.worker'
import { updateSettings, useSettings, useVocabulary } from './store'

const LANG = 'ja'
/** When this changes, people are asked whether to split their lessons again. */
export const VERSION = `${ENGINE}/${RULES}`
/** Stands for the words that the browser finds. */
const BROWSER = 'browser'
/** Stands between words in `plain`. No text has it. */
const BETWEEN = '\u001F'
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
  await db.transaction('rw', db.splitters, db.splitterData, db.splitLessons, async () => {
    await db.splitters.clear()
    await db.splitterData.clear()
    await db.splitLessons.filter(({ version }) => version !== BROWSER).delete()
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

/** What split a lesson when its words were counted, and how those words were corrected. */
const countedWith = ({ split = '' }: Lesson): [version: string, corrections: string] => {
  const [version = '', corrections = ''] = split.split('+')
  return [version, corrections]
}

const plainTokens = (sentence: string, lang: string) =>
  tokensOf(
    sentence.split(BETWEEN).map((text) => ({ text })),
    lang,
  )

/**
 * Finds the words of a lesson, unless that was done before, and counts them again if needed.
 * A lesson that has words keeps them, but for two reasons: the browser's were only a stopgap
 * until the splitter was downloaded, and the person can ask for newer ones with `again`.
 */
async function prepare({ id, lang, text }: Lesson, again: boolean) {
  if (!language(lang).unspaced) return recount(id, text, lang, '')
  const splits = lang === LANG && works(await db.splitters.get(LANG))
  const stored = await db.splitLessons.get(id)
  const before: SplitLesson['sentences'] = stored
    ? [
        ...stored.sentences,
        ...(stored.plain ?? []).map((sentence): [string, Token[]] => [
          sentence.replaceAll(BETWEEN, ''),
          plainTokens(sentence, lang),
        ]),
      ]
    : []
  // At once, so that a lesson that can't be split again still has its words.
  remember(before, lang)
  const stale = splits && !!stored && stored.version !== VERSION
  const replace = stale && (again || stored.version === BROWSER)
  const known = new Map(replace ? [] : before)
  const wanted = sentencesOf(text, lang)
  const missing = wanted.filter((sentence) => !known.has(sentence))
  const version = stored && !replace ? stored.version : splits ? VERSION : BROWSER
  if (missing.length > 0) {
    const tokens = splits ? await split(missing) : missing.map((s) => roughTokens(s, lang))
    for (const [i, sentence] of missing.entries()) known.set(sentence, tokens[i] as Token[])
  }
  const sentences = wanted.map((s): [string, Token[]] => [s, known.get(s) as Token[]])
  remember(sentences, lang)
  // While the splitter can't run, new sentences in a lesson that it split wait for it.
  if (missing.length > 0 && (splits || version === BROWSER)) {
    await db.splitLessons.put(
      version === BROWSER
        ? {
            lessonId: id,
            version,
            sentences: [],
            plain: sentences.map(([, tokens]) => tokens.map((t) => t.text).join(BETWEEN)),
          }
        : { lessonId: id, version, sentences },
    )
  }
  await recount(id, text, lang, version === BROWSER ? '' : version)
}

/** Splits saved sentences, so that a review can show how their words are read. */
export async function prepareSaved(texts: string[]) {
  const wanted = new Set(texts)
  const found: [string, Token[]][] = []
  // Most were split with their lesson. The analyser only starts for the rest.
  await db.splitLessons.each(({ sentences }) => {
    for (const [text, tokens] of sentences) {
      if (wanted.delete(text.trim())) found.push([text.trim(), tokens])
    }
  })
  const missing = [...wanted]
  if (missing.length > 0 && works(await db.splitters.get(LANG))) {
    const tokens = await split(missing)
    for (const [i, text] of missing.entries()) found.push([text, tokens[i] as Token[]])
  }
  remember(found)
}

/** Not an edit of the lesson, so it never outweighs reading elsewhere. */
async function recount(id: string, text: string, lang: string, version: string) {
  const corrections = cutsMark(text, lang)
  const split = corrections ? `${version}+${corrections}` : version
  const now = await db.lessons.get(id)
  if (now?.text !== text || (now.split ?? '') === split) return
  const counts = measure(text, lang)
  await db.transaction('rw', db.lessons, async () => {
    const now = await db.lessons.get(id)
    if (now?.text !== text) return
    const { split: _, ...rest } = now
    await db.lessons.put({ ...rest, ...counts, ...(split && { split }) })
  })
}

/** Whether the person said yes to splitting lessons again with this version. */
function useAgain() {
  const { splitAgain } = useSettings()
  return splitAgain?.version === VERSION && splitAgain.yes
}

/** True once a lesson can be shown. When splitting fails, it's shown as it always was. */
export function usePrepared(lesson: Lesson | null | undefined): boolean {
  const splitter = useSplitter()
  const again = useAgain()
  const [ready, setReady] = useState('')
  const unspaced = !!lesson && !!language(lesson.lang).unspaced
  const waits = lesson?.lang === LANG && splitter === undefined
  const by = lesson?.lang === LANG && works(splitter) ? splitter?.file : ''
  const key = unspaced && !waits ? `${by} ${lesson.id} ${lesson.text}` : ''
  const latest = useRef({ lesson, again })
  latest.current = { lesson, again }
  useEffect(() => {
    const { lesson, again } = latest.current
    if (!key || !lesson) return
    let wanted = true
    prepare(lesson, again)
      .catch(toastError)
      .then(() => wanted && setReady(key))
    return () => {
      wanted = false
    }
  }, [key])
  return !unspaced || (!waits && ready === key)
}

/** Brings the word counts of the library up to date, one lesson at a time. */
export function useRecount(lessons: Lesson[] | undefined) {
  const splitter = useSplitter()
  const again = useAgain()
  const { lang, cuts } = useVocabulary()
  const tried = useRef(new Set<string>())
  /** How each text is corrected, since finding that out takes a look at all of it. */
  const marks = useRef({ cuts, of: new Map<string, string>() })
  useEffect(() => {
    if (splitter === undefined) return
    if (marks.current.cuts !== cuts) marks.current = { cuts, of: new Map() }
    const markOf = ({ text }: Lesson) => {
      if (cuts.length === 0) return ''
      const { of } = marks.current
      const mark = of.get(text) ?? cutsMark(text, lang)
      of.set(text, mark)
      return mark
    }
    const outdated = (l: Lesson) => {
      const [version, corrections] = countedWith(l)
      if (corrections !== markOf(l)) return true
      if (l.lang !== LANG) return false
      if (works(splitter)) return !version || (again && version !== VERSION)
      return !splitter && !!version
    }
    /** Another text in the same lesson is another try, and so are other corrections. */
    const nameOf = (l: Lesson) =>
      `${works(splitter)} ${again} ${markOf(l)} ${l.id} ${l.edition?.mark}`
    const next = lessons?.find(
      (l) => l.lang === lang && outdated(l) && !tried.current.has(nameOf(l)),
    )
    if (!next) return
    // Only once each, so that one that fails isn't tried forever.
    tried.current.add(nameOf(next))
    prepare(next, again).catch(() => {})
  }, [again, cuts, lang, lessons, splitter])
}

/** How many Japanese lessons have words from before a newer way of finding them. */
export function useOlderSplits(): number {
  const splitter = useSplitter()
  const count = useLiveQuery(
    () =>
      db.splitLessons.filter(({ version }) => version !== VERSION && version !== BROWSER).count(),
    [],
  )
  return works(splitter) ? (count ?? 0) : 0
}

/** Null when the person hasn't said yet whether to split them again. */
export function useSplitAnswer(): boolean | null {
  const { splitAgain } = useSettings()
  return splitAgain?.version === VERSION ? splitAgain.yes : null
}

export const answerSplitAgain = (yes: boolean) =>
  updateSettings({ splitAgain: { version: VERSION, yes } })
