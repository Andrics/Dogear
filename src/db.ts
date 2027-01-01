import Dexie, { type Table } from 'dexie'
import type { AudioChoice } from './lib/audiochoice'
import type { Bookmark } from './lib/bookmarks'
import type { Cut } from './lib/cuts'
import type { Lookup } from './lib/dictionary'
import type { Edition } from './lib/edition'
import type { Cue } from './lib/importers'
import type { Picture } from './lib/pictures'
import type { Activity } from './lib/progress'
import type { SentenceCard } from './lib/sentences'
import type { Credit, Voice } from './lib/stories'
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
  /**
   * What split the text when `vocab` and `words` were counted, when it wasn't just the browser.
   * Written and read by `splitter.ts` only.
   */
  split?: string
  /** Subtitle timing, one for each paragraph. */
  cues?: Cue[]
  /** The lines that start a paragraph, when its sentences have a line each. Books have that. */
  starts?: number[]
  /** Ready-made translations, one for each sentence. */
  translations?: string[]
  /**
   * Whether this lesson's video syncs, whatever the setting for all videos says. Null follows
   * that setting again. It has its own time, so reading elsewhere never undoes it.
   */
  videoSync?: { on: boolean | null; at: number }
  bookmarks?: Bookmark[]
  /** Which changes of the text and its timing are in this copy. Missing until one is made. */
  edition?: Edition
  /** Who made a downloaded story. It stays for as long as any of the story does. */
  credit?: Credit
}

export interface Recording {
  lessonId: string
  name: string
  blob: Blob
  /** When it was put here. Tells it apart from the one before. Missing in old ones. */
  addedAt?: number
  /** Who is heard, when it came with a downloaded story. */
  voice?: Voice
  /** Another device replaced the text by a different one since this was added. */
  outdated?: true
}

/** What is known about a recording for syncing it. Kept apart, so that noting it copies no sound. */
export interface AudioState {
  lessonId: string
  /** `addedAt` of the recording this is about. With another one there now, that one replaces it. */
  of: number | undefined
  /** The rest is as in a video. */
  chosenAt?: number
  synced?: string
  replaces?: string
  clash?: string
}

/** Where a lesson's video is on this device. Only a video that came in by syncing is a copy. */
export interface Video {
  lessonId: string
  name: string
  /** In the Android app, and for a video that the Windows app downloaded. */
  uri?: string
  /** When the person chose this file. */
  chosenAt?: number
  /** The synced version that this is the same as. */
  synced?: string
  /** The synced version that this one was chosen to replace. */
  replaces?: string
  /** A synced version from another device that competes with this one. The person decides. */
  clash?: string
  /** As in a recording. */
  outdated?: true
  /** Set when the video is kept in `videoParts`, under this name, instead of in a file. */
  copy?: string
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

/**
 * A piece of a video that came in by syncing. Audio is kept here too until all of it has arrived.
 */
export interface VideoPart {
  copy: string
  n: number
  data: Blob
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

/** A dictionary that the person added from a file. */
export interface OwnStored extends StoredDictionary {
  id: string
  name: string
  /** It is Japanese and never says how its words bend. */
  unclassed: boolean
  addedAt: number
}

export interface DictionaryBlock {
  /** Or the id of what else is kept in blocks, such as a person's own dictionary. */
  lang: string
  n: number
  data: Uint8Array
}

/** Downloaded pitch accents. Their blocks are kept with those of the dictionaries. */
export type StoredAccents = StoredDictionary

/** A downloaded list of word forms. Its blocks are kept there too. */
export type StoredForms = StoredDictionary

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

/**
 * A lesson's sentences, split into words. It is kept so that a new version of the app or the
 * browser doesn't change the words of a lesson that someone is reading.
 */
export interface SplitLesson {
  lessonId: string
  /** What found the words. */
  version: string
  /** The words of the Japanese splitter come with their readings. */
  sentences: [text: string, tokens: Token[]][]
  /** The browser's words, as sentences with `BETWEEN` between the words. */
  plain?: string[]
}

/** The shape of a recording's sound, for drawing it. It can always be made again. */
export interface Wave {
  lessonId: string
  /** Which recording it was made from. */
  name: string
  size: number
  /** From 0 for silence to 1. Empty when the sound can't be read. */
  bars: number[]
}

export class AppDatabase extends Dexie {
  lessons!: Table<Lesson, string>
  recordings!: Table<Recording, string>
  /** They stay out of backups and the synced state, since a video's place is different on each device. */
  videos!: Table<Video, string>
  videoHandles!: Table<VideoHandle, string>
  videoParts!: Table<VideoPart, [string, number]>
  /** They sync apart from the lessons, so that older versions can't drop them. */
  pictures!: Table<Picture, string>
  terms!: Table<Term, string>
  sentences!: Table<SentenceCard, string>
  activity!: Table<Activity, string>
  /** What was deleted, so a merge doesn't bring it back. */
  tombstones!: Table<Tombstone, string>
  lookups!: Table<CachedLookup, string>
  /** Downloaded dictionaries. They stay out of backups and sync, since each device can get its own. */
  dictionaries!: Table<StoredDictionary, string>
  /** Dictionaries from the person's own files. Their blocks are kept with the others. */
  ownDictionaries!: Table<OwnStored, string>
  dictionaryBlocks!: Table<DictionaryBlock, [string, number]>
  /** These stay out of backups and sync too. */
  splitters!: Table<StoredSplitter, string>
  splitterData!: Table<SplitterData, string>
  splitLessons!: Table<SplitLesson, string>
  accents!: Table<StoredAccents, string>
  /** How the person corrected words. They sync like pictures, apart from everything else. */
  cuts!: Table<Cut, string>
  forms!: Table<StoredForms, string>
  /** They stay out of backups and sync. */
  waves!: Table<Wave, string>
  /** Only about this device, so they stay out of backups and sync. */
  audioStates!: Table<AudioState, string>
  /** Which lessons' audio syncs, where the person chose that. They sync like corrections. */
  audioChoices!: Table<AudioChoice, string>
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
    this.version(5).stores({ videoParts: '[copy+n], copy' })
    this.version(6).stores({ splitters: 'lang', splitterData: 'lang', splitLessons: 'lessonId' })
    this.version(7).stores({ pictures: 'lessonId' })
    this.version(8).stores({ accents: 'lang' })
    this.version(9).stores({ cuts: 'id, lang' })
    this.version(10).stores({ forms: 'lang' })
    this.version(11).stores({ ownDictionaries: 'id, lang' })
    this.version(12).stores({ waves: 'lessonId' })
    this.version(13).stores({ audioStates: 'lessonId', audioChoices: 'lessonId' })
  }
}

export const db = new AppDatabase()
