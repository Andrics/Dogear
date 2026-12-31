// Works out where the pronunciation of Taiwan differs from the mainland's, from the word list of
// McBopomofo, and writes src/lib/taiwan.ts. Only needed when that list or pinyin-pro changes.
//
//   node dictionaries/taiwan.ts <BPMFMappings.txt> <BPMFBase.txt>
//
// Both are in https://github.com/openvanilla/McBopomofo/tree/master/Source/Data
import { readFileSync, writeFileSync } from 'node:fs'
import { fold, inTaiwan, readingsOf, type TaiwanTables, zhuyin } from '../src/lib/chinese.ts'

const [source, base] = process.argv.slice(2)
if (!source || !base) throw new Error('Say where the word list and the characters are.')

// Written before its syllable here, as in the app.
const neutral = (syllable: string) =>
  syllable.endsWith('˙') ? `˙${syllable.slice(0, -1)}` : syllable
// Their tone follows from the next word, and the app shows the one they have alone.
const CHANGING = new Set(['一', '不'])

/** Every sound that a character has in Taiwan. */
const known = new Set<string>()
for (const line of readFileSync(base, 'utf8').split('\n')) {
  const [character = '', sound = ''] = line.split(' ')
  known.add(`${fold(character)}${neutral(sound)}`)
}

interface Word {
  characters: string[]
  mainland: string[]
  /** All ways to say it, which the list has in no particular order. */
  taiwan: string[][]
}
const words = new Map<string, Word>()
for (const line of readFileSync(source, 'utf8').split('\n')) {
  const [text = '', ...syllables] = line.trim().split(' ')
  const word = fold(text)
  const characters = [...word]
  if (characters.length !== syllables.length || characters.length < 2) continue
  let entry = words.get(word)
  if (!entry) {
    const mainland = readingsOf([{ text: word, norm: word }]).map(zhuyin)
    if (!mainland.every(Boolean)) continue
    entry = { characters, mainland, taiwan: [] }
    words.set(word, entry)
  }
  const { mainland } = entry
  entry.taiwan.push(
    syllables.map((syllable, i) =>
      CHANGING.has(characters[i] as string) || mainland[i] === 'ㄦ'
        ? (mainland[i] as string)
        : neutral(syllable),
    ),
  )
}

/** 覺得 has a light 得, but the list leaves that out in longer words with it. */
const LIGHT = /(?<=[觉记懂显值晓舍])得/
for (const { characters, mainland, taiwan } of words.values()) {
  const at = characters.join('').search(LIGHT)
  if (at < 0) continue
  for (const one of taiwan) one[at] = mainland[at] as string
}

const differences = (a: string[], b: string[]) => a.filter((s, i) => s !== b[i]).length
const closest = (to: string[], all: string[][]) =>
  all.reduce((best, one) => (differences(to, one) < differences(to, best) ? one : best))

const votes = new Map<string, Map<string, number>>()
for (const { characters, mainland, taiwan } of words.values()) {
  for (const [i, sound] of closest(mainland, taiwan).entries()) {
    const key = `${characters[i]}${mainland[i]}`
    const mine = votes.get(key) ?? new Map<string, number>()
    votes.set(key, mine.set(sound, (mine.get(sound) ?? 0) + 1))
  }
}
const sounds = new Map<string, string>()
for (const [key, found] of votes) {
  // A sound that exists there too belongs to another meaning: 為 is ㄨㄟˊ and ㄨㄟˋ. A light one
  // depends on the word.
  if (known.has(key) || key.includes('˙')) continue
  const all = [...found.values()].reduce((a, b) => a + b)
  const [sound, times] = [...found].reduce((a, b) => (b[1] > a[1] ? b : a))
  if (times > all / 2 && key !== `${[...key][0]}${sound}`) sounds.set(key, sound)
}
// Both are said, but these are the standard ones, and the usual ones in schoolbooks.
for (const line of ['液ㄧㄝˋ ㄧˋ', '俄ㄜˊ ㄜˋ', '血ㄒㄩㄝˋ ㄒㄧㄝˇ', '质ㄓˋ ㄓˊ']) {
  const [key, sound] = line.split(' ') as [string, string]
  sounds.set(key, sound)
}

const tables: TaiwanTables = { sounds, words: new Map(), longest: 1 }
// Short words first, so that a long one is only listed when its parts don't already make it right.
for (const [word, { characters, mainland, taiwan }] of [...words].sort(
  (a, b) => a[1].characters.length - b[1].characters.length,
)) {
  const now = inTaiwan(characters, mainland, new Set([characters.length]), tables)
  if (taiwan.some((one) => differences(now, one) === 0)) continue
  const best = closest(now, taiwan)
  // Its own sound is kept where both exist, since the list also has rare ones.
  tables.words.set(word, best)
  tables.longest = Math.max(tables.longest, characters.length)
}

const packed = {
  sounds: [...sounds].map((pair) => pair.join(' ')).join('|'),
  words: [...tables.words].map(([word, best]) => [word, ...best].join(' ')).join('|'),
}
writeFileSync(
  new URL('../src/lib/taiwan.ts', import.meta.url),
  `// Made by dictionaries/taiwan.ts from the word list of McBopomofo:
// https://github.com/openvanilla/McBopomofo
/*!
${readFileSync(new URL('../public/mcbopomofo-license.txt', import.meta.url), 'utf8').trim()}
*/
export default {
  sounds:
    '${packed.sounds}',
  words:
    '${packed.words}',
}
`,
)
console.log(`${sounds.size} sounds, ${tables.words.size} of ${words.size} words`)
console.log([...sounds].map((p) => p.join('>')).join(' '))
const list = [...tables.words]
console.log(
  list
    .filter((_, i) => i % Math.ceil(list.length / 150) === 0)
    .map(([w, z]) => `${w} ${words.get(w)?.mainland.join('')}>${z.join('')}`)
    .join('\n'),
)
