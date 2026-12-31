// How Chinese is read above its characters: pinyin as on the mainland, zhuyin as in Taiwan, where
// zhuyin is used. Loaded by hanzi.ts.
import { fold, inTaiwan, readingsOf, readTaiwan, type TaiwanTables, zhuyin } from './chinese.ts'
import taiwan from './taiwan.ts'
import type { Token } from './text.ts'

let made: TaiwanTables | undefined
const tables = () => {
  made ??= readTaiwan(taiwan)
  return made
}

/** The reading of every character in a sentence. Empty for what isn't Chinese. */
export function readAloud(tokens: Token[], as: 'pinyin' | 'zhuyin'): string[] {
  const pinyin = readingsOf(tokens)
  if (as === 'pinyin') return pinyin
  const ends = new Set<number>()
  let at = 0
  for (const { text } of tokens) {
    at += [...text].length
    ends.add(at)
  }
  const characters = [...fold(tokens.map((t) => t.text).join(''))]
  const mainland = pinyin.map((syllable) => syllable && zhuyin(syllable))
  const out = inTaiwan(characters, mainland, ends, tables())
  at = 0
  for (const { text } of tokens) {
    // The word for "and", unlike the same character in 和平.
    if (fold(text) === '和' && mainland[at] === 'ㄏㄜˊ') out[at] = 'ㄏㄢˋ'
    at += [...text].length
  }
  return out
}

/** The pinyin that a dictionary gives for a word, in the zhuyin of Taiwan. */
export function zhuyinOf(word: string, pinyin: string): string {
  const characters = [...fold(word)]
  const syllables = pinyin.split(' ')
  if (syllables.length !== characters.length) return zhuyin(pinyin)
  const mainland = syllables.map((syllable, i) =>
    /\p{Script=Han}/u.test(characters[i] as string) ? zhuyin(syllable) : syllable,
  )
  const usual = readingsOf([{ text: word, norm: word }]).map(zhuyin)
  // Words that are written the same can be read in another way, which the list doesn't have.
  const isUsual = usual.every((sound, i) => sound === mainland[i])
  const known = isUsual ? tables() : { ...tables(), words: new Map<string, string[]>() }
  return inTaiwan(characters, mainland, new Set([characters.length]), known).join(' ')
}
