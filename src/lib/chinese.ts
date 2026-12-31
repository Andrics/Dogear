// Simplified and traditional characters, and how Chinese is read. Loaded by hanzi.ts.
import { Converter as ToTraditional } from 'opencc-js/cn2t'
import { Converter as ToSimplified } from 'opencc-js/t2cn'
import { customPinyin, pinyin } from 'pinyin-pro'
import type { Token } from './text.ts'

export type Script = 'simplified' | 'traditional'

const HAN = /\p{Script=Han}/u
const HAN_ONLY = /^\p{Script=Han}+$/u

const once = <T>(make: () => T) => {
  let made: T | undefined
  return () => {
    made ??= make()
    return made
  }
}
/** 揹 isn't in the table, although its own table of traditional characters makes it from 背. */
const simplifier = once(() => ToSimplified({ from: 'tw', to: 'cn' }))
const simplify = (text: string) => simplifier()(text).replaceAll('揹', '背')
const traditional = once(() => ToTraditional({ from: 'cn', to: 'tw' }))

/** A simplified form that both ways of writing a word share. */
export const fold = simplify

const changes = (a: string, b: string) => {
  const other = [...b]
  return [...a].filter((c, i) => c !== other[i]).length
}

/**
 * Writes text in the other characters, always with as many as before. Text that is already
 * written that way stays as it is: some traditional characters are also simplified ones.
 */
export function convert(text: string, to: Script): string {
  if (!HAN.test(text)) return text
  const simple = simplify(text)
  const full = traditional()(text)
  const isTraditional = changes(text, simple) >= changes(text, full)
  if (to === 'simplified') return isTraditional ? simple : text
  return isTraditional && simple !== text ? text : full
}

customPinyin({ 背着: 'bēi zhe', 长得: 'zhǎng de', 还书: 'huán shū' })

// 得 is said de after a verb. In these it means to get, and is said dé.
const GETS = /[到出分意失奖罪病知体以票胜名手逞当力]/
const GETTING = /[获取所赢难求夺博心自]/
const PERCEIVES = /[听看找做拿感见想办买说吃学记]/
/** Before 得 as a word of its own, these leave it as děi: 我得走了. */
const MUST = /^(?:[我你您他她它咱谁]|[我你他她它咱]们|大家|所以|就|都|还|也|总|又|今天|明天|现在)$/
/** 儿 is a word part of its own here, and otherwise only an r at the end. */
const CHILD = /[女婴幼孤男胎小少孩宠健生育新患]儿$/

/** Fixes what depends on the words around a character. */
function adjust(syllables: string[], words: { text: string; start: number }[]) {
  for (const [i, { text, start }] of words.entries()) {
    const characters = [...text]
    const before = words[i - 1]
    const joined = before && before.start + [...before.text].length === start
    const previous = joined && HAN_ONLY.test(before.text) ? before.text : ''
    const next = words[i + 1]
    const following = next && next.start === start + characters.length ? next.text : ''
    if (text === '得') {
      if (syllables[start] !== 'dé') continue
      if (!previous || MUST.test(previous)) syllables[start] = following ? 'děi' : 'dé'
      else syllables[start] = 'de'
      continue
    }
    if (text === '地') {
      // 慢慢地 is slowly, and 这块地 is this piece of land.
      if ([...previous].length > 1 && HAN.test(following)) syllables[start] = 'de'
      continue
    }
    if (text === '儿' && previous && !CHILD.test(previous + text)) syllables[start] = 'r'
    // 听|得到 is to be able to hear, and 得到 alone is to get.
    if (text.startsWith('得到') && PERCEIVES.test([...previous].at(-1) ?? '')) {
      syllables[start] = 'de'
    }
    for (const [n, character] of characters.entries()) {
      if (n === 0) continue
      const at = start + n
      const last = characters[n - 1] as string
      const after = characters[n + 1] ?? ''
      if (character === '得' && syllables[at] === 'dé') {
        const gets =
          (GETS.test(after) && !PERCEIVES.test(last)) ||
          GETTING.test(last) ||
          (last === '不' && n === 1)
        if (!gets) syllables[at] = 'de'
      }
      // 慢慢地 as one word.
      if (character === '地' && !after && n > 1 && last === characters[n - 2]) syllables[at] = 'de'
      if (character === '儿' && !after && !CHILD.test(text)) syllables[at] = 'r'
    }
  }
}

/** Pinyin of every character in a sentence. Empty for what isn't Chinese. */
export function readingsOf(tokens: Token[]): string[] {
  const text = simplify(tokens.map((t) => t.text).join(''))
  const characters = [...text]
  const found = pinyin(text, { type: 'array', toneSandhi: false })
  if (found.length !== characters.length) return characters.map(() => '')
  const syllables = characters.map((c, i) => (HAN.test(c) && found[i] !== c ? found[i] : '') ?? '')
  let start = 0
  const words: { text: string; start: number }[] = []
  for (const token of tokens) {
    const length = [...token.text].length
    if (token.norm) words.push({ text: characters.slice(start, start + length).join(''), start })
    start += length
  }
  adjust(syllables, words)
  return syllables
}

const INITIALS: Record<string, string> = {
  zh: 'ㄓ',
  ch: 'ㄔ',
  sh: 'ㄕ',
  b: 'ㄅ',
  p: 'ㄆ',
  m: 'ㄇ',
  f: 'ㄈ',
  d: 'ㄉ',
  t: 'ㄊ',
  n: 'ㄋ',
  l: 'ㄌ',
  g: 'ㄍ',
  k: 'ㄎ',
  h: 'ㄏ',
  j: 'ㄐ',
  q: 'ㄑ',
  x: 'ㄒ',
  r: 'ㄖ',
  z: 'ㄗ',
  c: 'ㄘ',
  s: 'ㄙ',
}
const FINALS: Record<string, string> = {
  a: 'ㄚ',
  o: 'ㄛ',
  e: 'ㄜ',
  ê: 'ㄝ',
  ai: 'ㄞ',
  ei: 'ㄟ',
  ao: 'ㄠ',
  ou: 'ㄡ',
  an: 'ㄢ',
  en: 'ㄣ',
  ang: 'ㄤ',
  eng: 'ㄥ',
  er: 'ㄦ',
  i: 'ㄧ',
  ia: 'ㄧㄚ',
  io: 'ㄧㄛ',
  ie: 'ㄧㄝ',
  iai: 'ㄧㄞ',
  iao: 'ㄧㄠ',
  iu: 'ㄧㄡ',
  ian: 'ㄧㄢ',
  in: 'ㄧㄣ',
  iang: 'ㄧㄤ',
  ing: 'ㄧㄥ',
  u: 'ㄨ',
  ua: 'ㄨㄚ',
  uo: 'ㄨㄛ',
  uai: 'ㄨㄞ',
  ui: 'ㄨㄟ',
  uan: 'ㄨㄢ',
  un: 'ㄨㄣ',
  uang: 'ㄨㄤ',
  ong: 'ㄨㄥ',
  ü: 'ㄩ',
  üe: 'ㄩㄝ',
  üan: 'ㄩㄢ',
  ün: 'ㄩㄣ',
  iong: 'ㄩㄥ',
}
/** Syllables without a consonant are spelled in their own way. */
const ALONE: Record<string, string> = {
  yi: 'i',
  ya: 'ia',
  yo: 'io',
  ye: 'ie',
  yai: 'iai',
  yao: 'iao',
  you: 'iu',
  yan: 'ian',
  yin: 'in',
  yang: 'iang',
  ying: 'ing',
  wu: 'u',
  wa: 'ua',
  wo: 'uo',
  wai: 'uai',
  wei: 'ui',
  wan: 'uan',
  wen: 'un',
  wang: 'uang',
  weng: 'ong',
  yu: 'ü',
  yue: 'üe',
  yuan: 'üan',
  yun: 'ün',
  yong: 'iong',
}
const TONES = ['\u0304', '\u0301', '\u030C', '\u0300']
const MARKS = ['', 'ˊ', 'ˇ', 'ˋ']

/** One syllable of pinyin in zhuyin: xué is ㄒㄩㄝˊ. Null when it isn't one. */
function zhuyinSyllable(syllable: string): string | null {
  const parts = syllable.toLowerCase().normalize('NFD')
  const tone = TONES.findIndex((mark) => parts.includes(mark))
  const plain = parts.replace(/[\u0304\u0301\u030C\u0300]/g, '').normalize('NFC')
  const finish = (sounds: string) => (tone < 0 ? `˙${sounds}` : sounds + MARKS[tone])
  if (plain === 'r') return 'ㄦ'
  const alone = FINALS[ALONE[plain] ?? plain]
  if (alone && !/^[iuü]/.test(plain)) return finish(alone)
  const [, initial = '', rest = ''] = /^([zcs]h|[b-df-hj-np-txz])(.+)$/.exec(plain) ?? []
  const consonant = INITIALS[initial]
  if (!consonant) return null
  // zhi, chi, shi, ri, zi, ci and si have no vowel in zhuyin.
  if (rest === 'i' && /^(?:[zcs]h?|r)$/.test(initial)) return finish(consonant)
  const final = FINALS[/^[jqx]$/.test(initial) ? rest.replace(/^u/, 'ü') : rest]
  return final ? finish(consonant + final) : null
}

/** Pinyin with spaces between its syllables, in zhuyin. What isn't pinyin stays. */
export const zhuyin = (reading: string) =>
  reading.replace(/[\p{L}\p{M}]+/gu, (syllable) => zhuyinSyllable(syllable) ?? syllable)

/** What a sound of the mainland is in Taiwan, by character, and whole words that differ more. */
export interface TaiwanTables {
  /** `期ㄑㄧ` is ㄑㄧˊ. */
  sounds: Map<string, string>
  /** Zhuyin of each character, by the simplified word. */
  words: Map<string, string[]>
  longest: number
}

export function readTaiwan({ sounds, words }: { sounds: string; words: string }): TaiwanTables {
  const list = words.split('|').map((line): [string, string[]] => {
    const [word = '', ...zhuyin] = line.split(' ')
    return [word, zhuyin]
  })
  return {
    sounds: new Map(sounds.split('|').map((line) => line.split(' ') as [string, string])),
    words: new Map(list),
    longest: Math.max(0, ...list.map(([word]) => [...word].length)),
  }
}

/**
 * Turns mainland zhuyin into what is said in Taiwan. `ends` has the positions where words of the
 * text end: a listed word may be a part of one, or several whole ones, but never cut two apart.
 */
export function inTaiwan(
  characters: string[],
  mainland: string[],
  ends: Set<number>,
  { sounds, words, longest }: TaiwanTables,
): string[] {
  const out = mainland.map((zhuyin, i) => sounds.get(`${characters[i]}${zhuyin}`) ?? zhuyin)
  let from = 0
  for (let at = 0; at < characters.length; ) {
    if (ends.has(at)) from = at
    let step = 1
    for (let end = Math.min(characters.length, at + longest); end > at + 1; end--) {
      let cut = false
      for (let i = at + 1; i < end; i++) cut ||= ends.has(i)
      if (cut && !(at === from && ends.has(end))) continue
      const found = words.get(characters.slice(at, end).join(''))
      if (!found) continue
      for (const [i, zhuyin] of found.entries()) if (mainland[at + i]) out[at + i] = zhuyin
      step = end - at
      break
    }
    for (let i = at + 1; i < at + step; i++) if (ends.has(i)) from = i
    at += step
  }
  return out
}
