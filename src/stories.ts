// Stories people download inside the app. Each becomes a lesson like any other.
import { db } from './db'
import { download, fetchOffer, fetchPublished, type Show } from './dictionaries'
import { fileName } from './lib/lesson'
import { type Image, jpeg, type Picture } from './lib/pictures'
import {
  type PublishedFile,
  STORIES_FORMAT,
  type StoryFile,
  type StoryList,
  type StoryOffer,
  storyLessonId,
} from './lib/stories'
import { storyLesson, withTiming } from './lib/storylesson'
import { thisDevice } from './store'

export const allStories = (lang: string) => `stories-${lang}`

/** The stories there are for a language, the easiest first. */
export async function getStories(lang: string, signal?: AbortSignal): Promise<StoryOffer[]> {
  const list = await fetchPublished<StoryList>(`stories/${lang}.json`, 'stories', signal)
  if (list.format !== STORIES_FORMAT) {
    throw new Error('The stories need a newer version of Dogear.')
  }
  return list.stories
}

export const sizeOf = (stories: StoryOffer[]) =>
  stories.reduce((n, { size, cover }) => n + size + cover.size, 0)

export const voicesSize = (stories: StoryOffer[]) =>
  stories.reduce((n, { audio }) => n + (audio?.size ?? 0), 0)

async function store(offer: StoryOffer, lang: string, story: StoryFile, cover: Uint8Array) {
  const lessonId = storyLessonId(lang, offer.id)
  const { sha256: hash, width, height } = offer.cover
  const image: Image = { hash, width, height, shape: 'whole', crop: { x: 0, y: 0, w: 1, h: 1 } }
  // As old as the lesson, so that a picture chosen on another device wins over it.
  const picture: Picture = { lessonId, at: 1, image, data: jpeg(new Uint8Array(cover)) }
  await db.transaction('rw', db.lessons, db.pictures, db.tombstones, async () => {
    // It may have come in by syncing in the meantime, with a place in it.
    if (await db.lessons.get(lessonId)) return
    const grave = `lesson:${lessonId}`
    const deleted = await db.tombstones.get(grave)
    await db.lessons.add(storyLesson(offer, story, lang, deleted?.at))
    await db.pictures.put(picture)
    await db.tombstones.delete(grave)
  })
}

async function storeVoice(
  offer: StoryOffer & { audio: PublishedFile },
  lang: string,
  story: StoryFile,
  sound: Uint8Array<ArrayBuffer>,
) {
  if (!story.voice) return
  const lessonId = storyLessonId(lang, offer.id)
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
  stories: StoryOffer[],
  lang: string,
  voices = false,
): Promise<boolean> {
  return download(id, async (signal, show) => {
    const ids = stories.map((s) => storyLessonId(lang, s.id))
    const here = new Set((await db.lessons.bulkGet(ids)).map((l) => l?.id))
    const read = new Set((await db.recordings.bulkGet(ids)).map((r) => r?.lessonId))
    const work = stories.map((offer, i) => {
      const { audio } = offer
      return {
        offer,
        text: !here.has(ids[i]),
        voiced: voices && audio && !read.has(ids[i]) ? { ...offer, audio } : null,
      }
    })
    const total = work.reduce(
      (n, { offer, text, voiced }) =>
        n +
        (text || voiced ? offer.size : 0) +
        (text ? offer.cover.size : 0) +
        (voiced?.audio.size ?? 0),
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
    for (const { offer, text, voiced } of work) {
      if (!text && !voiced) continue
      const story: StoryFile = JSON.parse(new TextDecoder().decode(await get(offer)))
      if (text) await store(offer, lang, story, await get(offer.cover))
      if (voiced) await storeVoice(voiced, lang, story, await get(voiced.audio))
    }
  })
}
