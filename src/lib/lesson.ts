import type { Lesson } from '../db'
import type { Imported } from './importers'
import { cleanText, parseText } from './text'

export function buildLesson(
  source: Imported & { translations?: string[] },
  lang: string,
  extra: Partial<Lesson> = {},
  now = Date.now(),
): Lesson {
  const text = cleanText(source.text)
  const vocab = new Set<string>()
  let words = 0
  let sentences = 0
  const paragraphs = parseText(text, lang)
  for (const paragraph of paragraphs) {
    for (const sentence of paragraph.sentences) {
      sentences++
      words += sentence.words
      for (const token of sentence.tokens) if (token.norm) vocab.add(token.norm)
    }
  }
  return {
    id: crypto.randomUUID(),
    lang,
    title: source.title.trim() || text.split('\n')[0]?.slice(0, 60) || 'Untitled',
    text,
    course: '',
    order: 0,
    createdAt: now,
    updatedAt: now,
    openedAt: 0,
    position: 0,
    furthest: 0,
    finishedAt: 0,
    vocab: [...vocab],
    words,
    sentences,
    // Timing is only right while every caption still has its own line.
    ...(source.cues?.length === paragraphs.length && { cues: source.cues }),
    ...(source.translations && { translations: source.translations }),
    ...extra,
  }
}
