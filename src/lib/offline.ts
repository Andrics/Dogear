// Looks words up in a downloaded dictionary.

import type { StoredItem, StoredWord } from './dictfile.ts'
import type { Entry } from './dictionary.ts'
import { baseForms } from './japanese.ts'
import { dictionaryKey } from './text.ts'

export type ReadKey = (key: string) => Promise<StoredItem[] | undefined>

/** More than this is noise: some short Japanese readings belong to dozens of words. */
const MOST = 6
/** The longest stretch of text tried as one word, in languages written without spaces. */
const REACH = 12

const show = ({ w, r, s }: StoredWord): Entry => ({
  word: w,
  ...(r && { reading: r }),
  senses: s.map(([partOfSpeech, ...definitions]) => ({ partOfSpeech, definitions })),
})

/** Everything listed under a key. Words that are explained elsewhere are followed there. */
async function wordsAt(key: string, read: ReadKey): Promise<StoredWord[]> {
  const words: StoredWord[] = []
  for (const item of ((await read(key)) ?? []).slice(0, MOST * 2)) {
    if (!Array.isArray(item)) {
      words.push(item)
      continue
    }
    const [target, index] = item
    const there = ((await read(target)) ?? []).filter((i): i is StoredWord => !Array.isArray(i))
    if (index === undefined) words.push(...there)
    else if (typeof index === 'string') words.push(...there.filter(({ r }) => r === index))
    else if (there[index]) words.push(there[index])
  }
  return words
}

/** The words that `text` can be, exactly as long as it is. */
async function matches(
  text: string,
  lang: string,
  read: ReadKey,
  unclassed: boolean,
): Promise<StoredWord[]> {
  if (lang !== 'ja') return wordsAt(dictionaryKey(text, lang), read)
  const found: StoredWord[] = []
  for (const { word, kind } of baseForms(text)) {
    for (const entry of await wordsAt(dictionaryKey(word, lang), read)) {
      if (kind === '' || unclassed || entry.c?.includes(kind)) found.push(entry)
    }
  }
  return found
}

/**
 * Finds the words in a piece of text without spaces. The longest word wins, and it may run on
 * into what comes `after`, because the reader sometimes splits a word in the middle.
 */
async function scan(text: string, after: string, lang: string, read: ReadKey, unclassed: boolean) {
  const found: StoredWord[] = []
  const all = text + after
  for (let at = 0; at < text.length; ) {
    let step = 0
    for (let end = Math.min(all.length, at + REACH); end > at; end--) {
      const words = await matches(all.slice(at, end), lang, read, unclassed)
      if (words.length === 0) continue
      step ||= end - at
      found.push(...words)
      // The part that was tapped is worth showing next to the longer word it belongs to.
      if (end > text.length && at < text.length) end = Math.min(end, text.length + 1)
      else break
    }
    at += step || 1
  }
  return found
}

/**
 * Looks up `text` as it stands in the lesson, with the rest of its sentence as `after`.
 * Gives nothing when the dictionary doesn't have it. `unclassed` is for a Japanese dictionary
 * that never says how its words bend, so that every guess has to be believed.
 */
export async function lookUpOffline(
  text: string,
  after: string,
  lang: string,
  read: ReadKey,
  unclassed = false,
): Promise<Entry[]> {
  let found: StoredWord[]
  if (lang === 'ja' || lang === 'zh') {
    // Only what is joined to the text can be part of the same word.
    const joined = /^[\p{L}\p{M}ー]*/u.exec(after)?.[0] ?? ''
    found = await scan(text, joined.slice(0, REACH), lang, read, unclassed)
  } else {
    found = await matches(text, lang, read, unclassed)
  }
  // The same word can turn up under several forms and spellings, unpacked anew each time.
  const different = new Map<string, StoredWord>()
  for (const word of found) {
    const id = JSON.stringify([word.r, word.s])
    if (!different.has(id)) different.set(id, word)
  }
  return [...different.values()].slice(0, MOST).map(show)
}
