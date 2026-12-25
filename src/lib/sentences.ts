import { type Card, dueAfter, type Term } from './terms'

/** A whole sentence, saved to be reviewed. */
export interface SentenceCard extends Card {
  /** See `sentenceId`. */
  id: string
  lang: string
  text: string
  /** Only words have these. */
  parts?: undefined
}

/**
 * The same sentence saved on two devices is one card. The double bar keeps the id apart from
 * those of words: older versions take every deletion they don't recognize for a word's.
 */
export const sentenceId = (lang: string, text: string) => `${lang}||${text}`

export function newSentence(
  init: Pick<SentenceCard, 'lang' | 'text' | 'meaning'>,
  now = Date.now(),
): SentenceCard {
  const text = init.text.trim()
  return {
    ...init,
    id: sentenceId(init.lang, text),
    text,
    status: 1,
    createdAt: now,
    updatedAt: now,
    due: dueAfter(1, now),
  }
}

export const isSentence = (card: Term | SentenceCard): card is SentenceCard =>
  card.parts === undefined
