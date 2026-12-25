import Dexie, { type Table } from 'dexie'
import type { Bookmark } from './lib/bookmarks'
import type { Lookup } from './lib/dictionary'
import type { Cue } from './lib/importers'
import type { Activity } from './lib/progress'
import type { SentenceCard } from './lib/sentences'
import type { Term } from './lib/terms'
import type { Token } from './lib/text'

export interface Lesson {
  id: string
  lang: string
  title: string
  text: string
  /** Lessons with the same course are shown together, in `order`. */
  course: string
  order: number
  createdAt: number
  updatedAt: number
  /** 0 until it is opened. */
  openedAt: number
  /** Sentence at the top of the current page. */
  position: number
  /** One past the last sentence read. Words before it have been counted. */
  furthest: number
  finishedAt: number
  /** Different words in the text, kept so the library can show how many are new. */
  vocab: string[]
  words: number
  sentences: number
  /** What split the text when `vocab` and `words` were counted, when it wasn't the browser. */
  split?: string
  /** Subtitle timing, one for each paragraph. */
  cues?: Cue[]
  /** Ready-made translations, one for each sentence. */
  translations?: string[]
  bookmarks?: Bookmark[]
}

export interface Recording {
  lessonId: string
  name: string
  blob: Blob
}

/** Where a lesson's video is on this device. The video itself is never copied. */
export interface Video {
  lessonId: string
  name: string
  /** In the Android app. */
  uri?: string
  /** Where watching stopped, in seconds. */
  time: number
}

/**
 * The browser's own reference to a video, also used by the desktop app. It has its own table
 * so that it's only read when a video is opened after a restart: Chromium can crash when one
 * is read back in a private window.
 */
export interface VideoHandle {
  lessonId: string
  handle: FileSystemFileHandle
}

export interface Tombstone {
  /** `lesson:<id>`, `term:<id>` or `sentence:<id>` */
  id: string
  at: number
}

export interface CachedLookup {
  /** `${lang}|${word}` */
  id: string
  lookup: Lookup
  at: number
}

export interface StoredDictionary {
  lang: string
  /** Names the edition, so a newer one can be told apart. */
  file: string
  /** In bytes, both to download and to keep. */
  size: number
  words: number
  /** The first key of each block, in order. */
  firstKeys: string[]
}

export interface DictionaryBlock {
  lang: string
  n: number
  data: Uint8Array
}

/** What splits a language into words. The download itself is kept apart, since it is big. */
export interface StoredSplitter {
  lang: string
  file: string
  engine: string
  size: number
  /** Starts that never finished. After a few, the app stops trying by itself. */
  tries: number
}

export interface SplitterData {
  lang: string
  data: Uint8Array<ArrayBuffer>
}

/** A lesson's sentences, split into words. It can always be made again. */
export interface SplitLesson {
  lessonId: string
  version: string
  sentences: [text: string, tokens: Token[]][]
}

export class AppDatabase extends Dexie {
  lessons!: Table<Lesson, string>
  recordings!: Table<Recording, string>
  /** They stay out of backups and sync, since a video's place is different on each device. */
  videos!: Table<Video, string>
  videoHandles!: Table<VideoHandle, string>
  terms!: Table<Term, string>
  sentences!: Table<SentenceCard, string>
  activity!: Table<Activity, string>
  /** What was deleted, so a merge doesn't bring it back. */
  tombstones!: Table<Tombstone, string>
  lookups!: Table<CachedLookup, string>
  /** Downloaded dictionaries. They stay out of backups and sync, since each device can get its own. */
  dictionaries!: Table<StoredDictionary, string>
  dictionaryBlocks!: Table<DictionaryBlock, [string, number]>
  /** These stay out of backups and sync too. */
  splitters!: Table<StoredSplitter, string>
  splitterData!: Table<SplitterData, string>
  splitLessons!: Table<SplitLesson, string>
  meta!: Table<{ key: string; value: unknown }, string>

  constructor(name = 'dogear') {
    super(name)
    this.version(1).stores({
      lessons: 'id, lang',
      recordings: 'lessonId',
      terms: 'id, lang',
      activity: 'id, lang',
      tombstones: 'id',
      lookups: 'id',
      meta: 'key',
    })
    this.version(2).stores({ dictionaries: 'lang', dictionaryBlocks: '[lang+n], lang' })
    this.version(3).stores({ videos: 'lessonId', videoHandles: 'lessonId' })
    this.version(4).stores({ sentences: 'id, lang' })
    this.version(5).stores({ splitters: 'lang', splitterData: 'lang', splitLessons: 'lessonId' })
  }
}

export const db = new AppDatabase()
