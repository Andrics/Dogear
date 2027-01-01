// Stories people can download inside the app. `stories/build.ts` publishes a list for each
// language, a small file for each story, and one picture for each that all languages share.
import { type ChapterOffer, chapterLessonId } from './books.ts'
import type { Cue } from './importers'

export const STORIES_FORMAT = 1

/** Who made something, and under which license. It has to stay with it wherever it goes. */
export interface Credit {
  text: string
  pictures?: string
  translation?: string
  adaptation?: string
  /** Such as "CC BY 4.0". */
  license: string
  licenseUrl: string
  /** Where it was published. */
  project: string
  url: string
}

/** Who is heard in the recording of a story. */
export interface Voice {
  name: string
  license: string
  licenseUrl: string
  /** Where it was published. */
  url: string
  /** Who published it, when it isn't Global Storybooks. */
  project?: string
}

export interface PublishedFile {
  file: string
  size: number
  sha256: string
}

/** 1 has a few words with each picture, 3 has whole paragraphs. */
export type Level = 1 | 2 | 3

export interface StoryOffer extends PublishedFile {
  /** The same in every language. */
  id: string
  title: string
  /** The title in English, when that isn't the language of the story. */
  english?: string
  level: Level
  /** Pages with a picture each in the original. */
  pages: number
  author: string
  cover: PublishedFile & { width: number; height: number }
  /** A recording of someone reading it, for some stories. */
  audio?: PublishedFile
}

export interface StoryList {
  format: number
  stories: StoryOffer[]
}

/** Short sentences that don't belong together, each read by a person. */
export interface SentenceSet extends PublishedFile {
  /** Its place in the list, from 1. */
  id: string
  title: string
  /** The first one, to show what they are like. */
  first: string
  sentences: number
  audio: PublishedFile
}

export interface SentenceList {
  format: number
  sets: SentenceSet[]
}

/** Enough of a story or a set to give it a place in the library. */
export type Placed =
  | Pick<StoryOffer, 'id' | 'level' | 'pages'>
  | Pick<SentenceSet, 'id' | 'first'>
  | Pick<ChapterOffer, 'id' | 'book' | 'place'>

export const isSet = <T extends Placed>(offer: T): offer is Extract<T, { first: string }> =>
  'first' in offer

export const isChapter = <T extends Placed>(offer: T): offer is Extract<T, { book: string }> =>
  'book' in offer

export interface StoryFile {
  title: string
  pages: { text: string; english?: string }[]
  credit: Credit
  /** Says when each line of the text is spoken in the recording. */
  voice?: Voice & { cues: Cue[] }
}

export const LEVELS: Record<Level, { name: string; about: string }> = {
  1: { name: 'First stories', about: 'A few words or one short sentence at a time.' },
  2: { name: 'Short stories', about: 'Two or three sentences at a time.' },
  3: { name: 'Longer stories', about: 'Whole paragraphs, with more to follow.' },
}

/** The level for how many words come with each picture in English, so that languages compare. */
export function levelOf(words: number, pages: number): Level {
  const each = words / pages
  return each <= 12 ? 1 : each <= 30 ? 2 : 3
}

/** Every device gives a story the same lesson, so that syncing doesn't double it. */
export const storyLessonId = (lang: string, id: string) => `story-${lang}-${id}`
export const setLessonId = (lang: string, id: string) => `sentences-${lang}-${id}`

export const offerLessonId = (lang: string, offer: Placed) =>
  (isSet(offer) ? setLessonId : isChapter(offer) ? chapterLessonId : storyLessonId)(lang, offer.id)

const isLink = (v: unknown) => typeof v === 'string' && v.startsWith('https://')
const isName = (v: unknown) => typeof v === 'string' && v !== ''

export function isCredit(v: Partial<Credit> | null): v is Credit {
  return (
    !!v &&
    [v.text, v.license, v.project].every(isName) &&
    [v.licenseUrl, v.url].every(isLink) &&
    [v.pictures, v.translation, v.adaptation].every((name) => name === undefined || isName(name))
  )
}

export const isVoice = (v: Partial<Voice> | null): v is Voice =>
  !!v && [v.name, v.license].every(isName) && [v.licenseUrl, v.url].every(isLink)
