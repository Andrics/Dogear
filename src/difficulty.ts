// Works out how hard the lessons are, one at a time, so that a big library stays quick. It only
// takes a moment, so the results are kept until the app closes and never synced or saved.
import { useEffect, useSyncExternalStore } from 'react'
import type { Lesson } from './db'
import {
  type CommonWords,
  type Difficulty,
  difficultyOf,
  hasLevels,
  type NoLevel,
  readCommonWords,
} from './lib/difficulty'
import { createStore } from './store'

type Result = Difficulty | NoLevel

const files = import.meta.glob<string>('./data/levels/*.txt', { query: '?raw', import: 'default' })

/** Only the last language, since the lists of all of them would fill a phone's memory. */
let common: { lang: string; words: Promise<CommonWords> } | null = null

function commonWords(lang: string): Promise<CommonWords> {
  if (common?.lang !== lang) {
    const load = files[`./data/levels/${lang}.txt`]
    if (!load) throw new Error(`There is no list of common words for ${lang}.`)
    const words = load().then(readCommonWords)
    common = { lang, words }
    // A list that didn't load can be tried again.
    words.catch(() => {
      if (common?.words === words) common = null
    })
  }
  return common.words
}

interface Kept {
  text: string
  captions: boolean
  result: Result
}

const results = createStore<ReadonlyMap<string, Kept>>(new Map())

/** A story with a recording is timed too, but its lines are whole sentences. */
const isCaptions = (lesson: Lesson) => !!lesson.cues && !lesson.credit
const isCurrent = (kept: Kept | undefined, lesson: Lesson): kept is Kept =>
  kept?.text === lesson.text && kept.captions === isCaptions(lesson)

const pause = () => new Promise((resolve) => setTimeout(resolve))
/** Results are shown together, because each time the whole library is drawn again. */
const SHOW_EVERY = 150

async function work(lessons: Lesson[], signal: AbortSignal) {
  const found = new Map<string, Kept>()
  let shown = performance.now()
  const show = () => {
    if (found.size === 0) return
    results.set(new Map([...results.get(), ...found]))
    found.clear()
    shown = performance.now()
  }
  for (const lesson of lessons) {
    const { id, lang, text } = lesson
    if (!hasLevels(lang) || isCurrent(results.get().get(id), lesson)) continue
    const words = await commonWords(lang)
    await pause()
    if (signal.aborted) break
    const captions = isCaptions(lesson)
    found.set(id, { text, captions, result: difficultyOf(text, lang, words, captions) })
    if (performance.now() - shown > SHOW_EVERY) show()
  }
  show()
}

/** The level of a lesson, or why it has none. Undefined until that is known. */
export type LevelOf = (lesson: Lesson) => Result | undefined

export function useDifficulty(lessons: Lesson[] | undefined): LevelOf {
  const all = useSyncExternalStore(results.subscribe, results.get)
  useEffect(() => {
    if (!lessons) return
    const controller = new AbortController()
    // Nothing else depends on it, so without a level a lesson just doesn't show one.
    work(lessons, controller.signal).catch(() => {})
    return () => controller.abort()
  }, [lessons])
  return (lesson) => {
    if (!hasLevels(lesson.lang)) return 'language'
    const kept = all.get(lesson.id)
    return isCurrent(kept, lesson) ? kept.result : undefined
  }
}
