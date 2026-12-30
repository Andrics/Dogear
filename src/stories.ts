// Stories people download inside the app. Each becomes a lesson like any other.
import { db } from './db'
import { download, fetchOffer, fetchPublished, type Show } from './dictionaries'
import { type Image, jpeg, type Picture } from './lib/pictures'
import {
  STORIES_FORMAT,
  type StoryFile,
  type StoryList,
  type StoryOffer,
  storyLessonId,
} from './lib/stories'
import { storyLesson } from './lib/storylesson'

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

/** Downloads stories one after the other. Those that are done stay when it's cancelled. */
export function downloadStories(id: string, stories: StoryOffer[], lang: string): Promise<boolean> {
  return download(id, async (signal, show) => {
    const total = sizeOf(stories)
    let done = 0
    const get = async (offer: { file: string; size: number; sha256: string }) => {
      const showAll: Show = ({ received }) =>
        show({ received: done + received, total, storing: false })
      const file = await fetchOffer(offer, signal, showAll, 'stories')
      done += offer.size
      return file
    }
    for (const offer of stories) {
      const story: StoryFile = JSON.parse(new TextDecoder().decode(await get(offer)))
      await store(offer, lang, story, await get(offer.cover))
    }
  })
}
