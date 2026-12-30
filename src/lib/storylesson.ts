import type { Lesson } from '../db'
import { buildLesson } from './lesson'
import { type StoryFile, type StoryOffer, storyLessonId } from './stories'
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

export function storyLesson(
  offer: Pick<StoryOffer, 'id' | 'level' | 'pages'>,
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
      id: storyLessonId(lang, offer.id),
      course: 'Easy stories',
      // In the same order as the list they were downloaded from.
      order: (offer.level * 1000 + offer.pages) * 10_000 + Number(offer.id),
      // An old date, so that a copy that has been read always wins a merge. Only one that is
      // brought back has to be later than its own deletion.
      updatedAt: deletedAt + 1,
      credit: story.credit,
    },
    now,
  )
}
