import type { Lesson } from '../db'
import { buildLesson, replaceContent } from './lesson'
import { isChapter, isSet, offerLessonId, type Placed, type StoryFile } from './stories'
import { parseText } from './text'

/**
 * The English for each sentence of a story. The original only says which pages belong together,
 * so a page whose sentences don't pair up gets none, rather than the wrong ones.
 */
export function pairSentences(pages: StoryFile['pages'], lang: string): string[] | undefined {
  const sentences = (text: string, code: string) =>
    parseText(text, code).flatMap((p) => p.sentences.map((s) => s.text))
  const paired = pages.flatMap(({ text, english = '' }) => {
    const mine = sentences(text, lang)
    const theirs = sentences(english, 'en')
    if (mine.length === theirs.length) return theirs
    if (mine.length === 1) return [theirs.join(' ')]
    return mine.map(() => '')
  })
  return paired.some(Boolean) ? paired : undefined
}

const placeOf = (offer: Placed) =>
  isSet(offer)
    ? { course: 'Short sentences', order: Number(offer.id) }
    : isChapter(offer)
      ? { course: offer.book, order: offer.place }
      : {
          course: 'Easy stories',
          // In the same order as the list they were downloaded from.
          order: (offer.level * 1000 + offer.pages) * 10_000 + Number(offer.id),
        }

/** In a book, a page is a paragraph with a line for every sentence. */
function startsOf(pages: StoryFile['pages']): number[] {
  let line = 0
  return pages.map(({ text }) => {
    const start = line
    line += text.split('\n').length
    return start
  })
}

export function storyLesson(
  offer: Placed,
  story: StoryFile,
  lang: string,
  /** When it was deleted, if it was here before. */
  deletedAt = 0,
  now = Date.now(),
): Lesson {
  const translations = pairSentences(story.pages, lang)
  return buildLesson(
    {
      title: story.title,
      text: story.pages.map((p) => p.text).join('\n'),
      ...(translations && { translations }),
    },
    lang,
    {
      id: offerLessonId(lang, offer),
      ...placeOf(offer),
      ...(isChapter(offer) && { starts: startsOf(story.pages) }),
      // An old date, so that a copy that has been read always wins a merge. Only one that is
      // brought back has to be later than its own deletion.
      updatedAt: deletedAt + 1,
      credit: story.credit,
    },
    now,
  )
}

/**
 * The lesson of a story with the timing of its recording. A text that the person changed stays
 * as it is, and then the recording goes without timing. An older edition of the story is
 * replaced by the one that is read aloud.
 */
export function withTiming(
  lesson: Lesson,
  offer: Placed,
  story: StoryFile,
  device: string,
  now = Date.now(),
): Lesson {
  if (!story.voice) return lesson
  const fresh = storyLesson(offer, story, lesson.lang)
  const isSame = lesson.text === fresh.text
  if (!isSame && (lesson.edition || !lesson.credit)) return lesson
  const { text, translations, title, credit } = fresh
  const timed = replaceContent(
    lesson,
    {
      text,
      cues: story.voice.cues,
      ...(translations && { translations }),
      title: isSame ? lesson.title : title,
    },
    device,
    now,
  )
  return {
    ...timed,
    ...(!isSame && credit && { credit }),
    // Nobody read or changed anything, so a copy that is being read elsewhere still wins.
    updatedAt: lesson.updatedAt,
  }
}
