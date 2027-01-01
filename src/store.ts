import { useSyncExternalStore } from 'react'
import { starterLessons } from './data/starters'
import { db, type Lesson, type Recording, type Video } from './db'
import { mergeBookmarks } from './lib/bookmarks'
import { type Cut, cutId, cutsOf, setCuts } from './lib/cuts'
import { type Lookup, lookUp } from './lib/dictionary'
import { foldHanzi, hanzi, loadHanzi } from './lib/hanzi'
import type { Image, Picture, Shape } from './lib/pictures'
import { type Activity, type Count, localDate, type Study } from './lib/progress'
import type { Kind, Mode } from './lib/review'
import { SavedChinese, SavedJapanese, SavedRuns, savedWords } from './lib/saved'
import { isSentence, newSentence, type SentenceCard, sentenceId } from './lib/sentences'
import { KNOWN, newTerm, type Term } from './lib/terms'
import type { Phrases } from './lib/text'

export interface Settings {
  /** Empty until the person picks one. */
  lang: string
  /** Language that sentences are translated into. */
  translateTo: string
  theme: 'auto' | 'light' | 'dark'
  textSize: number
  speechRate: number
  /** Words to read each day. */
  dailyGoal: number
  /** Look words up online as soon as they are tapped. */
  autoLookup: boolean
  /** Save a new word at stage 1 as soon as it is tapped. */
  autoLevel: boolean
  /** What to show above Japanese words. */
  readings: 'none' | 'furigana' | 'romaji'
  /** What to show above Chinese words. */
  chineseReadings: 'none' | 'pinyin' | 'zhuyin'
  /** Which characters to show Chinese in, whatever it was written with. */
  characters: 'original' | 'simplified' | 'traditional'
  reviewMode: Mode
  reviewKind: Kind
  /** Cards in one review session. 0 is all of them. */
  reviewSize: number
  /** Offer Hard and Easy too, next to Forgot and Knew it. */
  reviewFour: boolean
  /** Say each word or sentence in a review without being asked. */
  reviewSound: boolean
  videoRate: number
  videoVolume: number
  captions: boolean
  /** Keep the line being spoken in view under a video. */
  followCaptions: boolean
  /** See whether there is a newer version when the app starts. */
  findUpdates: boolean
  /** Warnings about something missing that were put away for good, as `language:kind`. */
  hiddenWarnings: string[]
  /** Which dictionary to show first, by id. Those that are missing here come in their usual order. */
  dictionaryOrder: string[]
  /** The version whose notice in the library was closed. */
  skippedVersion: string
  /** Show a notification when there is a newer version, even while the app is closed. */
  notifyUpdates: boolean
  /** Show a notification to study, at this time on these days. Sunday is day 0. */
  reminder: boolean
  reminderTime: string
  reminderDays: number[]
  /** In the person's own words. Empty for the usual ones. */
  reminderText: string
  /** Send this device's videos to Dropbox and fetch the others, unless a lesson says otherwise. */
  syncVideos: boolean
  syncAudio: boolean
  /** The shape picked last, so that the pictures in a library match without effort. */
  pictureShape: Shape
  /**
   * The answer to splitting lessons again with a newer way of finding words, which only counts
   * for that one.
   */
  splitAgain: { version: string; yes: boolean } | null
}

const DEFAULTS: Settings = {
  lang: '',
  translateTo: 'en',
  theme: 'auto',
  textSize: 21,
  speechRate: 0.9,
  dailyGoal: 500,
  autoLookup: true,
  autoLevel: true,
  readings: 'none',
  chineseReadings: 'none',
  characters: 'original',
  reviewMode: 'flip',
  reviewKind: 'all',
  reviewSize: 20,
  reviewFour: false,
  reviewSound: true,
  videoRate: 1,
  videoVolume: 1,
  captions: true,
  followCaptions: true,
  findUpdates: true,
  hiddenWarnings: [],
  dictionaryOrder: [],
  skippedVersion: '',
  notifyUpdates: false,
  reminder: false,
  reminderTime: '19:00',
  reminderDays: [0, 1, 2, 3, 4, 5, 6],
  reminderText: '',
  syncVideos: false,
  syncAudio: false,
  pictureShape: 'classic',
  splitAgain: null,
}

export function createStore<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(next: T) {
      value = next
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const settingsStore = createStore<Settings>(DEFAULTS)
export const getSettings = settingsStore.get
export const useSettings = () => useSyncExternalStore(settingsStore.subscribe, settingsStore.get)

export async function updateSettings(change: Partial<Settings>) {
  const langChanged = change.lang !== undefined && change.lang !== getSettings().lang
  if (langChanged) {
    await addStarters(change.lang as string)
    await loadVocabulary(change.lang as string)
  }
  settingsStore.set({ ...getSettings(), ...change })
  await db.meta.put({ key: 'settings', value: getSettings() })
}

/**
 * Every saved word and sentence of the current language, held in memory because the reader
 * needs the stage of every word on the page at once.
 */
export interface Vocabulary {
  lang: string
  /** Single words by their stored form. */
  words: Map<string, Term>
  /** Phrases by their first word. */
  phrases: Phrases<Term>
  all: Map<string, Term>
  /** Saved words by the parts they have since they were joined or split. */
  recut?: Map<string, Term>
  sentences: Map<string, SentenceCard>
  /** How the person corrected words. It's the same list until something about them changes. */
  cuts: Cut[]
}

function buildVocabulary(
  lang: string,
  saved: Iterable<Term>,
  sentences: Map<string, SentenceCard>,
): Vocabulary {
  const terms = [...saved]
  const cuts = cutsOf(lang)
  const all = new Map(terms.map((term) => [term.id, term]))
  const chinese = lang === 'zh' && hanzi()
  if (lang === 'ja' || chinese) {
    return {
      lang,
      words: chinese ? new SavedChinese(terms) : new SavedJapanese(terms),
      phrases: chinese ? new SavedRuns(terms, foldHanzi) : new SavedRuns(terms),
      all,
      sentences,
      cuts,
    }
  }
  return { lang, ...savedWords(terms, lang), all, sentences, cuts }
}

const vocabularyStore = createStore<Vocabulary>(buildVocabulary('', [], new Map()))
export const getVocabulary = vocabularyStore.get
export const useVocabulary = () =>
  useSyncExternalStore(vocabularyStore.subscribe, vocabularyStore.get)

export async function loadVocabulary(lang: string) {
  if (lang === 'zh') await loadHanzi()
  const [terms, sentences, cuts] = await Promise.all([
    db.terms.where('lang').equals(lang).toArray(),
    db.sentences.where('lang').equals(lang).toArray(),
    db.cuts.where('lang').equals(lang).toArray(),
  ])
  setCuts(lang, cuts)
  vocabularyStore.set(buildVocabulary(lang, terms, new Map(sentences.map((s) => [s.id, s]))))
}

function showTerms(changed: Term[], removed: string[] = []) {
  const current = getVocabulary()
  const all = new Map(current.all)
  for (const id of removed) all.delete(id)
  for (const term of changed) if (term.lang === current.lang) all.set(term.id, term)
  vocabularyStore.set(buildVocabulary(current.lang, all.values(), current.sentences))
}

/** Remembers how letters are cut into words, or forgets it when there are no parts. */
export async function saveCut(wanted: Omit<Cut, 'id' | 'at'>) {
  const { lang, letters, parts, sentence } = wanted
  if (parts && parts.join('') !== letters) throw new Error("This word can't be cut like that.")
  const id = cutId(lang, letters, sentence)
  // Later than every other one, whose result it corrects, even when another clock is ahead.
  const at = cutsOf(lang).reduce((latest, c) => Math.max(latest, c.at + 1), Date.now())
  const cut: Cut = { ...wanted, id, at }
  showCut(cut)
  await db.cuts.put(cut)
  // A sync may have reloaded them just before this one was stored.
  if (!cutsOf(lang).some((c) => c.id === id && c.at >= at)) await loadVocabulary(lang)
}

function showCut(cut: Cut) {
  const { lang, all, sentences } = getVocabulary()
  setCuts(cut.lang, [...cutsOf(cut.lang).filter((c) => c.id !== cut.id), cut])
  if (lang === cut.lang) vocabularyStore.set(buildVocabulary(lang, all.values(), sentences))
}

let device = ''
/** Tells this device apart from the others that sync with it. */
export const thisDevice = () => device

async function changeToday(lang: string, change: (today: Activity) => Partial<Activity>) {
  const date = localDate()
  const id = `${lang}|${date}|${device}`
  await db.transaction('rw', db.activity, async () => {
    const today: Activity = (await db.activity.get(id)) ?? {
      id,
      lang,
      date,
      device,
      read: 0,
      saved: 0,
      known: 0,
      reviewed: 0,
      updatedAt: 0,
    }
    await db.activity.put({ ...today, ...change(today), updatedAt: Date.now() })
  })
}

/** Adds to today's counts. */
export async function count(lang: string, what: Count, amount = 1) {
  if (amount > 0) await changeToday(lang, (today) => ({ [what]: today[what] + amount }))
}

/** Adds to the time studied today. */
export async function addTime(lang: string, study: Study, seconds: number) {
  if (seconds <= 0) return
  await changeToday(lang, ({ time }) => ({
    time: { ...time, [study]: (time?.[study] ?? 0) + seconds },
  }))
}

export async function saveTerm(term: Term) {
  const before = getVocabulary().all.get(term.id)
  showTerms([term])
  await db.transaction('rw', db.terms, db.tombstones, async () => {
    await db.terms.put(term)
    await db.tombstones.delete(`term:${term.id}`)
  })
  // A sync may have reloaded the words just before this one was stored.
  if (!getVocabulary().all.has(term.id)) showTerms([term])
  if (!before && term.status > 0 && term.status < KNOWN) await count(term.lang, 'saved')
  if (term.status === KNOWN && before?.status !== KNOWN) await count(term.lang, 'known')
}

export async function removeTerms(ids: string[]) {
  showTerms([], ids)
  const at = Date.now()
  await db.transaction('rw', db.terms, db.tombstones, async () => {
    await db.terms.bulkDelete(ids)
    await db.tombstones.bulkPut(ids.map((id) => ({ id: `term:${id}`, at })))
  })
}

function showSentence(id: string, sentence: SentenceCard | null) {
  const current = getVocabulary()
  if (sentence && sentence.lang !== current.lang) return
  const sentences = new Map(current.sentences)
  if (sentence) sentences.set(id, sentence)
  else sentences.delete(id)
  vocabularyStore.set({ ...current, sentences })
}

export async function saveSentence(sentence: SentenceCard) {
  const { id } = sentence
  showSentence(id, sentence)
  await db.transaction('rw', db.sentences, db.tombstones, async () => {
    await db.sentences.put(sentence)
    await db.tombstones.delete(`sentence:${id}`)
  })
  // A sync may have reloaded everything just before this one was stored.
  if (!getVocabulary().sentences.has(id)) showSentence(id, sentence)
}

export const saveCard = (card: Term | SentenceCard) =>
  isSentence(card) ? saveSentence(card) : saveTerm(card)

/** Takes back a review: the card is as it was, and today's counts are too. */
export async function undoReview(before: Term | SentenceCard, after: Term | SentenceCard) {
  const card = { ...before, updatedAt: Math.max(Date.now(), after.updatedAt + 1) }
  if (isSentence(card)) await saveSentence(card)
  else {
    showTerms([card])
    await db.transaction('rw', db.terms, db.tombstones, async () => {
      await db.terms.put(card)
      await db.tombstones.delete(`term:${card.id}`)
    })
  }
  const learned = !isSentence(card) && after.status === KNOWN && before.status !== KNOWN
  await changeToday(card.lang, (today) => ({
    reviewed: Math.max(0, today.reviewed - 1),
    known: Math.max(0, today.known - (learned ? 1 : 0)),
  }))
}

/** Saves a sentence, or gives one that is already saved its missing meaning. */
export async function addSentence(lang: string, text: string, meaning = '') {
  const saved = getVocabulary().sentences.get(sentenceId(lang, text.trim()))
  if (!saved) await saveSentence(newSentence({ lang, text, meaning }))
  else if (meaning && !saved.meaning) {
    await saveSentence({ ...saved, meaning, updatedAt: Date.now() })
  }
}

export async function removeSentence(id: string) {
  showSentence(id, null)
  await db.transaction('rw', db.sentences, db.tombstones, async () => {
    await db.sentences.delete(id)
    await db.tombstones.put({ id: `sentence:${id}`, at: Date.now() })
  })
}

/** Marks words as known in one go and returns their ids, so it can be undone. */
export async function markKnown(lang: string, norms: string[]): Promise<string[]> {
  const words = getVocabulary().words
  const terms = [...new Set(norms)]
    .filter((norm) => !words.has(norm))
    .map((norm) => newTerm({ lang, text: norm, parts: [norm], status: KNOWN }))
  showTerms(terms)
  await db.transaction('rw', db.terms, db.tombstones, async () => {
    await db.terms.bulkPut(terms)
    await db.tombstones.bulkDelete(terms.map((t) => `term:${t.id}`))
  })
  await count(lang, 'known', terms.length)
  return terms.map((t) => t.id)
}

export async function undoMarkKnown(lang: string, ids: string[]) {
  await removeTerms(ids)
  await db.transaction('rw', db.activity, async () => {
    const id = `${lang}|${localDate()}|${device}`
    const today = await db.activity.get(id)
    if (today) {
      const known = Math.max(0, today.known - ids.length)
      await db.activity.put({ ...today, known, updatedAt: Date.now() })
    }
  })
}

/** Adds a word list. Words that are already saved keep their stage and meaning. */
export async function importTerms(terms: Term[]): Promise<number> {
  const existing = new Set(
    await db.terms
      .where('id')
      .anyOf(terms.map((t) => t.id))
      .primaryKeys(),
  )
  const added = terms.filter((t) => !existing.has(t.id))
  await db.transaction('rw', db.terms, db.tombstones, async () => {
    await db.terms.bulkPut(added)
    await db.tombstones.bulkDelete(added.map((t) => `term:${t.id}`))
  })
  showTerms(added)
  return added.length
}

export const recordingOf = (lessonId: string, file: File): Recording => ({
  lessonId,
  name: file.name,
  blob: file,
  addedAt: Date.now(),
})

export async function addLessons(lessons: Lesson[], recording?: File) {
  await db.transaction('rw', db.lessons, db.recordings, async () => {
    await db.lessons.bulkAdd(lessons)
    const first = lessons[0]
    if (recording && first) {
      await db.recordings.put(recordingOf(first.id, recording))
    }
  })
}

/** Adds a recording to a lesson that has none. `swapContent` replaces one. */
export async function attachRecording(lessonId: string, file: File) {
  await db.recordings.put(recordingOf(lessonId, file))
  await updateLesson(lessonId, {})
}

export async function updateLesson(id: string, change: Partial<Lesson>) {
  await db.lessons.update(id, { ...change, updatedAt: Date.now() })
}

/**
 * Stores a place in a lesson, unless its text was replaced since it was read. Places are counted
 * in sentences, so in another text they would point anywhere. Returns whether it was stored.
 */
export async function updatePlace(
  seen: Pick<Lesson, 'id' | 'text'>,
  change: Partial<Lesson> | ((now: Lesson) => Partial<Lesson> | null),
): Promise<boolean> {
  return db.transaction('rw', db.lessons, async () => {
    const now = await db.lessons.get(seen.id)
    if (now?.text !== seen.text) return false
    const changed = typeof change === 'function' ? change(now) : change
    if (changed) await updateLesson(seen.id, changed)
    return !!changed
  })
}

/** Adds a bookmark at a sentence, or removes it. */
export async function setBookmark(
  seen: Pick<Lesson, 'id' | 'text'>,
  sentence: number,
  on: boolean,
) {
  await updatePlace(seen, (lesson) => {
    const mark = { sentence, at: Date.now(), ...(!on && { removed: true as const }) }
    const others = lesson.bookmarks?.filter((b) => b.sentence !== sentence)
    return { bookmarks: mergeBookmarks(others, [mark]) }
  })
}

/** Remembers that a lesson was opened. Not an edit, so it never outweighs reading elsewhere. */
export async function markOpened(id: string) {
  await db.lessons.update(id, { openedAt: Date.now() })
}

export async function removeLessons(ids: string[]) {
  const at = Date.now()
  const tables = [db.lessons, db.recordings, db.videos, db.pictures, db.tombstones]
  await db.transaction('rw', tables, async () => {
    await db.lessons.bulkDelete(ids)
    await db.recordings.bulkDelete(ids)
    await db.videos.bulkDelete(ids)
    await db.pictures.bulkDelete(ids)
    await db.tombstones.bulkPut(ids.map((id) => ({ id: `lesson:${id}`, at })))
  })
}

/** Gives a lesson a picture, or takes it away. */
export async function setPicture(lessonId: string, picture: { image: Image; data: Blob } | null) {
  await db.transaction('rw', db.lessons, db.pictures, async () => {
    if (!(await db.lessons.get(lessonId))) throw new Error('This lesson is gone.')
    // Always later than what it replaces, even when another device's clock is ahead.
    const at = Math.max(Date.now(), ((await db.pictures.get(lessonId))?.at ?? 0) + 1)
    await db.pictures.put({ lessonId, at, ...(picture ?? { image: null }) })
  })
}

export async function restoreLessons(
  lessons: Lesson[],
  recordings: Recording[],
  videos: Video[],
  pictures: Picture[],
) {
  const updatedAt = Date.now()
  const tables = [db.lessons, db.recordings, db.videos, db.pictures, db.tombstones]
  await db.transaction('rw', tables, async () => {
    await db.lessons.bulkPut(lessons.map((l) => ({ ...l, updatedAt })))
    await db.recordings.bulkPut(recordings)
    await db.videos.bulkPut(videos)
    await db.pictures.bulkPut(pictures)
    await db.tombstones.bulkDelete(lessons.map((l) => `lesson:${l.id}`))
  })
}

/** Puts the built-in lessons in the library, unless they were deleted before. */
async function addStarters(lang: string) {
  for (const lesson of starterLessons(lang)) {
    const gone = await db.tombstones.get(`lesson:${lesson.id}`)
    if (!gone && !(await db.lessons.get(lesson.id))) await db.lessons.add(lesson)
  }
}

/** Looks a word up, using the copy on this device when there is one. */
export async function cachedLookup(text: string, norm: string, lang: string): Promise<Lookup> {
  const id = `${lang}|${norm}`
  const cached = await db.lookups.get(id)
  if (cached) return cached.lookup
  const lookup = await lookUp(text, norm, lang)
  if (lookup.senses.length > 0) await db.lookups.put({ id, lookup, at: Date.now() })
  return lookup
}

export async function start() {
  const saved = await db.meta.get('settings')
  settingsStore.set({ ...DEFAULTS, ...(saved?.value as Partial<Settings> | undefined) })
  const stored = await db.meta.get('device')
  device = typeof stored?.value === 'string' ? stored.value : crypto.randomUUID()
  if (!stored) await db.meta.put({ key: 'device', value: device })
  const { lang } = getSettings()
  if (lang) {
    await addStarters(lang)
    await loadVocabulary(lang)
  }
  // Another tab may have changed the words while this one was in the background.
  document.addEventListener('visibilitychange', () => {
    const current = getSettings().lang
    if (!document.hidden && current) void loadVocabulary(current)
  })
}
