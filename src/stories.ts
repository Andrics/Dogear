// Stories people download inside the app. Each becomes a lesson like any other.
import { db } from './db'
import { download, fetchOffer, fetchPublished, fetchSound, type Show } from './dictionaries'
import { BOOKS_FORMAT, type BookList, type BookOffer, type ChapterOffer } from './lib/books'
import { fileName } from './lib/lesson'
import { type Image, jpeg, type Picture } from './lib/pictures'
import {
  offerLessonId,
  type PublishedFile,
  type SentenceList,
  type SentenceSet,
  STORIES_FORMAT,
  type StoryFile,
  type StoryList,
  type StoryOffer,
} from './lib/stories'
import { storyLesson, withTiming } from './lib/storylesson'
import { thisDevice } from './store'

type Source = StoryOffer | SentenceSet | ChapterOffer

const isStory = (offer: Source): offer is StoryOffer => 'cover' in offer
const soundOf = (offer: Source) => ('sound' in offer ? offer.sound : offer.audio)

export const allStories = (lang: string) => `stories-${lang}`
export const allChapters = (lang: string, book: string) => `book-${lang}-${book}`
export const allSentences = (lang: string) => `sentences-${lang}`

/** The stories there are for a language, the easiest first. */
export async function getStories(lang: string, signal?: AbortSignal): Promise<StoryOffer[]> {
  const list = await fetchPublished<StoryList>(`stories/${lang}.json`, 'stories', signal)
  if (list.format !== STORIES_FORMAT) {
    throw new Error('The stories need a newer version of Dogear.')
  }
  return list.stories
}

/** The sets of sentences there are for a language, the shortest sentences first. */
export async function getSentences(lang: string, signal?: AbortSignal): Promise<SentenceSet[]> {
  const list = await fetchPublished<SentenceList>(
    `stories/sentences-${lang}.json`,
    'sentences',
    signal,
  )
  return list.format === STORIES_FORMAT ? list.sets : []
}

/** The audiobooks there are for a language. */
export async function getBooks(lang: string, signal?: AbortSignal): Promise<BookOffer[]> {
  const list = await fetchPublished<BookList>(`stories/books-${lang}.json`, 'audiobooks', signal)
  if (list.format !== BOOKS_FORMAT) {
    throw new Error('The audiobooks need a newer version of Dogear.')
  }
  return list.books
}

export const setsSize = (sets: SentenceSet[]) =>
  sets.reduce((n, { size, audio }) => n + size + audio.size, 0)

export const sizeOf = (stories: StoryOffer[]) =>
  stories.reduce((n, { size, cover }) => n + size + cover.size, 0)

export const voicesSize = (stories: StoryOffer[]) =>
  stories.reduce((n, { audio }) => n + (audio?.size ?? 0), 0)

/** The picture of a story. Nothing else has one. */
function pictureOf(offer: StoryOffer, lessonId: string, cover: Uint8Array): Picture {
  const { sha256: hash, width, height } = offer.cover
  const image: Image = { hash, width, height, shape: 'whole', crop: { x: 0, y: 0, w: 1, h: 1 } }
  // As old as the lesson, so that a picture chosen on another device wins over it.
  return { lessonId, at: 1, image, data: jpeg(new Uint8Array(cover)) }
}

async function store(offer: Source, lang: string, story: StoryFile, cover?: Uint8Array) {
  const lessonId = offerLessonId(lang, offer)
  const picture = cover && isStory(offer) && pictureOf(offer, lessonId, cover)
  await db.transaction('rw', db.lessons, db.pictures, db.tombstones, async () => {
    // It may have come in by syncing in the meantime, with a place in it.
    if (await db.lessons.get(lessonId)) return
    const grave = `lesson:${lessonId}`
    const deleted = await db.tombstones.get(grave)
    await db.lessons.add(storyLesson(offer, story, lang, deleted?.at))
    if (picture) await db.pictures.put(picture)
    await db.tombstones.delete(grave)
  })
}

async function storeVoice(
  offer: Source,
  lang: string,
  story: StoryFile,
  sound: Uint8Array<ArrayBuffer>,
) {
  if (!story.voice) return
  const lessonId = offerLessonId(lang, offer)
  const { cues: _, ...voice } = story.voice
  const name = `${fileName(story.title) || 'story'}.mp3`
  const blob = new Blob([sound], { type: 'audio/mpeg' })
  await db.transaction('rw', db.lessons, db.recordings, async () => {
    const lesson = await db.lessons.get(lessonId)
    // It may have been deleted in the meantime, or got a recording of the person's own.
    if (!lesson || (await db.recordings.get(lessonId))) return
    await db.lessons.put(withTiming(lesson, offer, story, thisDevice()))
    await db.recordings.put({ lessonId, name, blob, voice })
  })
}

/**
 * Downloads stories one after the other, with their recordings when `voices` is set. What is on
 * this device already isn't downloaded again. Those that are done stay when it's cancelled.
 */
export function downloadStories(
  id: string,
  stories: Source[],
  lang: string,
  voices = false,
): Promise<boolean> {
  return download(id, async (signal, show) => {
    const ids = stories.map((s) => offerLessonId(lang, s))
    const here = new Set((await db.lessons.bulkGet(ids)).map((l) => l?.id))
    const read = new Set((await db.recordings.bulkGet(ids)).map((r) => r?.lessonId))
    const work = stories.map((offer, i) => {
      const audio = soundOf(offer)
      const cover = isStory(offer) ? offer.cover : undefined
      return {
        offer,
        cover,
        text: !here.has(ids[i]),
        voice: voices && !read.has(ids[i]) ? audio : undefined,
      }
    })
    const total = work.reduce(
      (n, { offer, cover, text, voice }) =>
        n + (text || voice ? offer.size : 0) + (text ? (cover?.size ?? 0) : 0) + (voice?.size ?? 0),
      0,
    )
    let done = 0
    const get = async (offer: PublishedFile) => {
      const showAll: Show = ({ received }) =>
        show({ received: done + received, total, storing: false })
      const file = await fetchOffer(offer, signal, showAll, 'stories')
      done += offer.size
      return file
    }
    const getVoice = async (voice: PublishedFile | ChapterOffer['sound']) => {
      if (!('url' in voice)) return get(voice)
      const file = await fetchSound(voice.url, signal, (received) =>
        show({ received: done + Math.min(received, voice.size), total, storing: false }),
      )
      done += voice.size
      return file
    }
    for (const { offer, cover, text, voice } of work) {
      if (!text && !voice) continue
      const story: StoryFile = JSON.parse(new TextDecoder().decode(await get(offer)))
      // Without its sound, only a story is worth having.
      const sound = voice && !isStory(offer) ? await getVoice(voice) : undefined
      if (text) await store(offer, lang, story, cover && (await get(cover)))
      if (voice) await storeVoice(offer, lang, story, sound ?? (await getVoice(voice)))
    }
  })
}
