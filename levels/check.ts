// Measures how well the levels work, on texts that say how hard they are and on texts that are
// the same in every language: node levels/check.ts <folder>, after levels/get.sh <folder>.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type CommonWords,
  type Difficulty,
  levelFor,
  readCommonWords,
  readingOf,
  scoreOf,
} from '../src/lib/difficulty.ts'
import { readStory } from '../stories/source.ts'
import { LEVELLED, newsArticles } from './sources.ts'

const [from] = process.argv.slice(2)
if (!from) throw new Error('Say where the originals are.')

const commonWords = (lang: string) =>
  readCommonWords(
    readFileSync(join(import.meta.dirname, '..', 'src', 'data', 'levels', `${lang}.txt`), 'utf8'),
  )

/** The scores of texts by their name. Those that are too short are left out. */
function score(texts: Map<string, string>, lang: string, common: CommonWords) {
  const scores = new Map<string, number>()
  for (const [name, text] of texts) {
    const reading = readingOf(text, lang, common)
    if (typeof reading !== 'string') scores.set(name, scoreOf(reading, common))
  }
  return scores
}

function show(title: string, scores: Map<string, number>) {
  const counts = [0, 0, 0, 0, 0]
  for (const s of scores.values()) (counts[levelFor(s) - 1] as number)++
  const mean = [...scores.values()].reduce((n, s) => n + s, 0) / scores.size
  console.log(`${title.padEnd(22)} ${mean.toFixed(2)}  ${counts.join(' / ')}`)
}

function stories(lang: string): Map<string, string> {
  const place = join(
    from as string,
    'stories',
    ['en', 'fr', 'pt'].includes(lang) ? 'asp-source' : 'global-asp',
    lang,
  )
  const files = existsSync(place) ? readdirSync(place).filter((f) => /^\d{4}_.*\.md$/.test(f)) : []
  return new Map(
    files.map((f) => [
      f.slice(0, 4),
      readStory(readFileSync(join(place, f), 'utf8'), lang).pages.join('\n'),
    ]),
  )
}

console.log('Number of texts from Beginner to Advanced\n')
const english = commonWords('en')
for (const [folder, name] of [
  ['Ele-Txt', 'Graded: elementary'],
  ['Int-Txt', 'Graded: intermediate'],
  ['Adv-Txt', 'Graded: advanced'],
] as const) {
  const place = join(from, 'graded', 'Texts-SeparatedByReadingLevel', folder)
  const texts = readdirSync(place)
    .filter((f) => f.endsWith('.txt'))
    .map((f): [string, string] => [
      f,
      readFileSync(join(place, f), 'utf8').replace(/^\uFEFF?\s*\w+\s*\n/, ''),
    ])
  show(name, score(new Map(texts), 'en', english))
}

const originals = {
  stories: score(stories('en'), 'en', english),
  news: score(newsArticles(from, 'en'), 'en', english),
}
let compared = 0
let same = 0
let near = 0
for (const lang of LEVELLED) {
  const common = commonWords(lang)
  const translated = {
    stories: score(stories(lang), lang, common),
    news: score(newsArticles(from, lang), lang, common),
  }
  for (const kind of ['stories', 'news'] as const) {
    if (translated[kind].size === 0) continue
    show(`${lang} ${kind}`, translated[kind])
    if (lang === 'en') continue
    for (const [name, s] of translated[kind]) {
      const original = originals[kind].get(name)
      if (original === undefined) continue
      const apart = Math.abs(levelFor(s) - levelFor(original)) as Difficulty | 0
      compared++
      if (apart === 0) same++
      if (apart <= 1) near++
    }
  }
}
const share = (n: number) => `${((100 * n) / compared).toFixed(1)}%`
console.log(`\n${compared} translations: ${share(same)} get the level of the English text,`)
console.log(`${share(near)} are at most one level away.`)
