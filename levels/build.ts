// Makes the lists of common words that lessons get their level from:
//
//   levels/get.sh <folder>
//   node levels/build.ts <folder>
//
// The results are in src/data/levels and come with the app. `levels/check.ts` measures them.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { commonKey, GROUPS, type Reading, readingOf } from '../src/lib/difficulty.ts'
import { LEVELLED, newsArticles, wordLists } from './sources.ts'

const [from] = process.argv.slice(2)
if (!from) throw new Error('Say where the originals are.')

function spreadOf(values: number[]): [mean: number, spread: number] {
  const mean = values.reduce((n, v) => n + v, 0) / values.length
  return [mean, Math.sqrt(values.reduce((n, v) => n + (v - mean) ** 2, 0) / values.length)]
}

let size = 0
for (const lang of LEVELLED) {
  const groups = new Map<string, number>()
  for (const list of wordLists(from, lang)) {
    const seen = new Set<string>()
    for (const word of list) {
      const key = commonKey(word, lang)
      if (!/^[\p{L}\p{M}'-]+$/u.test(key) || seen.has(key)) continue
      const group = GROUPS.findIndex((most) => seen.size < most)
      if (group < 0) break
      seen.add(key)
      groups.set(key, Math.min(group, groups.get(key) ?? group))
    }
  }
  const readings = [...newsArticles(from, lang).values()]
    .map((text) => readingOf(text, lang, { groups }))
    .filter((r): r is Reading => typeof r !== 'string')
  const news = [readings.map((r) => r.rarity), readings.map((r) => r.length)].flatMap(spreadOf)
  const lines = GROUPS.map((_, group) =>
    [...groups]
      .flatMap(([word, g]) => (g === group ? [word] : []))
      .sort()
      .join(' '),
  )
  const file = `${[news.map((n) => n.toFixed(4)).join(' '), ...lines].join('\n')}\n`
  writeFileSync(join(import.meta.dirname, '..', 'src', 'data', 'levels', `${lang}.txt`), file)
  size += Buffer.byteLength(file)
  console.log(`${lang}  ${groups.size} words, ${readings.length} articles`)
}
console.log(`${(size / 1e6).toFixed(1)} MB together`)
