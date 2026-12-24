// Finds the dictionary form of a bent Japanese word: 食べました is 食べる, 高くて is 高い.
// Every guess says what kind of word it would have to be, so the dictionary can refuse it.
import type { WordClass } from './dictfile.ts'

export interface Guess {
  word: string
  /** What the word has to be. Empty for the text as it was written. */
  kind: WordClass | ''
}

interface Rule {
  ending: string
  becomes: string
  /** What the bent form behaves like itself. 食べない bends like an adjective. */
  is: WordClass | 'te' | 'stem' | ''
  /** What is left once the ending is off. */
  leaves: WordClass | 'te' | 'stem'
}

const rules: Rule[] = []
const add = (is: Rule['is'], leaves: Rule['leaves'], becomes: string, endings: string) => {
  for (const ending of endings.split(' ')) rules.push({ ending, becomes, is, leaves })
}

// What follows the stem of a verb: 食べ, 読み, し.
add('', 'stem', '', 'ます ました ません ませんでした ましょう まして なさい ながら そう そうに')
add('adj', 'stem', '', 'たい')
add('v1', 'stem', '', 'すぎる')
// What follows the て form.
add('v1', 'te', '', 'いる る みる くれる あげる')
add('v5', 'te', '', 'しまう おく もらう いく')
add('vk', 'te', '', 'くる')
add('', 'te', '', 'ください から も は')

// Verbs like 食べる.
rules.push({ ending: '', becomes: 'る', is: 'stem', leaves: 'v1' })
add('te', 'v1', 'る', 'て')
add('', 'v1', 'る', 'た たら たり れば よう ろ よ ず ずに')
add('adj', 'v1', 'る', 'ない')
add('v1', 'v1', 'る', 'られる れる させる')

// Verbs like 読む, by the row their ending comes from.
const ROWS: [end: string, a: string, i: string, e: string, o: string, te: string, ta: string][] = [
  ['う', 'わ', 'い', 'え', 'お', 'って', 'った'],
  ['く', 'か', 'き', 'け', 'こ', 'いて', 'いた'],
  ['ぐ', 'が', 'ぎ', 'げ', 'ご', 'いで', 'いだ'],
  ['す', 'さ', 'し', 'せ', 'そ', 'して', 'した'],
  ['つ', 'た', 'ち', 'て', 'と', 'って', 'った'],
  ['ぬ', 'な', 'に', 'ね', 'の', 'んで', 'んだ'],
  ['ぶ', 'ば', 'び', 'べ', 'ぼ', 'んで', 'んだ'],
  ['む', 'ま', 'み', 'め', 'も', 'んで', 'んだ'],
  ['る', 'ら', 'り', 'れ', 'ろ', 'って', 'った'],
]
for (const [end, a, i, e, o, te, ta] of ROWS) {
  add('stem', 'v5', end, i)
  add('te', 'v5', end, te)
  add('', 'v5', end, `${ta} ${ta}ら ${ta}り ${e}ば ${e} ${o}う ${a}ず ${a}ずに`)
  add('adj', 'v5', end, `${a}ない`)
  add('v1', 'v5', end, `${a}れる ${a}せる ${e}る`)
}
add('te', 'v5', '行く', '行って')
add('', 'v5', '行く', '行った 行ったら 行ったり')
add('te', 'v5', 'いく', 'いって')
add('', 'v5', 'いく', 'いった いったら いったり')

// する, alone and after a noun, and 来る.
add('stem', 'vs', 'する', 'し')
add('te', 'vs', 'する', 'して')
add('', 'vs', 'する', 'した したら したり すれば しよう しろ せず せずに')
add('adj', 'vs', 'する', 'しない')
add('v1', 'vs', 'する', 'される させる できる')
for (const [kuru, ki, ko, ku] of [
  ['来る', '来', '来', '来'],
  ['くる', 'き', 'こ', 'く'],
] as const) {
  add('stem', 'vk', kuru, ki)
  add('te', 'vk', kuru, `${ki}て`)
  add('', 'vk', kuru, `${ki}た ${ki}たら ${ki}たり ${ku}れば ${ko}よう ${ko}い ${ko}ず ${ko}ずに`)
  add('adj', 'vk', kuru, `${ko}ない`)
  add('v1', 'vk', kuru, `${ko}られる ${ko}れる ${ko}させる`)
}

// Adjectives like 高い, which the ない and たい forms also follow.
add('te', 'adj', 'い', 'くて')
add('', 'adj', 'い', 'く かった かったら ければ さ そう そうな そうに')
add('adj', 'adj', 'い', 'くない')
add('v1', 'adj', 'い', 'くなる すぎる')
// Everyday contractions.
add('v1', 'te', 'て', 'てる')
add('v5', 'te', 'て', 'ちゃう')
add('v5', 'te', 'で', 'じゃう')
add('', 'adj', 'ない', 'なきゃ なくちゃ')

const byEnding = new Map<string, Rule[]>()
let longest = 0
for (const rule of rules) {
  byEnding.set(rule.ending, [...(byEnding.get(rule.ending) ?? []), rule])
  longest = Math.max(longest, rule.ending.length)
}

/** The text itself, then everything it could be a form of. */
export function baseForms(text: string): Guess[] {
  const found: (Omit<Guess, 'kind'> & { kind: Rule['leaves'] | '' })[] = [{ word: text, kind: '' }]
  const seen = new Set([`${text}|`])
  // The list grows while it is read, because taking one ending off can uncover another.
  for (const { word, kind } of found) {
    for (let length = Math.min(longest, word.length); length >= 0; length--) {
      for (const rule of byEnding.get(word.slice(word.length - length)) ?? []) {
        if (kind !== '' && rule.is !== kind) continue
        const base = word.slice(0, word.length - length) + rule.becomes
        // する can be left over alone, but a bare ending is not a word.
        if (length === word.length && rule.becomes.length < 2) continue
        const id = `${base}|${rule.leaves}`
        if (seen.has(id)) continue
        seen.add(id)
        found.push({ word: base, kind: rule.leaves })
      }
    }
  }
  const guesses: Guess[] = []
  for (const { word, kind } of found) {
    if (kind === 'te' || kind === 'stem') continue
    guesses.push({ word, kind })
    // 勉強する is listed as 勉強.
    if (kind === 'vs' && word.length > 2) guesses.push({ word: word.slice(0, -2), kind })
  }
  return guesses
}
