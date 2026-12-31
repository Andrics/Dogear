// Compares the number of words that the lists of forms give with the number in texts whose words
// people analysed by hand, the treebanks of https://universaldependencies.org. Only their parts
// for testing are used, because the lists were corrected with the others.
//
//   node dictionaries/measure.ts <folder with treebanks> <folder with the lists> [languages]
//
// The treebanks are copies of their repositories, such as UD_Spanish-AnCora. For each number of
// words, starting with the most common, it prints how far off the count is, how far off counting
// every form is, and two scores: how many of the words that were put together belong together,
// and how many that belong together were put together.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LANGUAGES } from '../src/lib/languages.ts'
import { dictionaryKey, normalizeWord } from '../src/lib/text.ts'
import { readForms } from './forms.ts'

const NAMES: Record<string, string> = { nb: 'Norwegian-Bokmaal' }
const NOT_WORDS = new Set(['PROPN', 'PUNCT', 'NUM', 'SYM', 'X', '_'])
const CONTENT = new Set(['NOUN', 'VERB', 'ADJ', 'ADV'])
const SIZES = [1000, 3000, 8000]

/** Every word of a treebank as the app would store it, most common first, with its base. */
function analysed(files: string[], lang: string): [word: string, base: string][] {
  const found = new Map<string, Map<string, number>>()
  const add = (text: string, base: string) => {
    const word = normalizeWord(text, lang)
    if (!/^\p{L}/u.test(word) || /\s/.test(word) || base === '_') return
    const bases = found.get(word) ?? new Map<string, number>()
    found.set(word, bases)
    const key = dictionaryKey(lang === 'ko' ? koreanBase(base) : base, lang)
    bases.set(key, (bases.get(key) ?? 0) + 1)
  }
  for (const file of files) {
    for (const sentence of readFileSync(file, 'utf8').split('\n\n')) {
      let whole: { text: string; end: number; parts: string[] } | null = null
      for (const line of sentence.split('\n')) {
        const [id = '', text = '', base = '', kind = ''] = line.split('\t')
        const range = /^(\d+)-(\d+)$/.exec(id)
        if (range) whole = { text, end: Number(range[2]), parts: [] }
        if (!/^\d+$/.test(id)) continue
        if (!whole) {
          if (!NOT_WORDS.has(kind)) add(text, base)
          continue
        }
        // Written as one word, such as "and the book" in Arabic. A learner saves it for "book".
        if (CONTENT.has(kind)) whole.parts.push(base)
        if (Number(id) < whole.end) continue
        if (whole.parts.length === 1) add(whole.text, whole.parts[0] as string)
        whole = null
      }
    }
  }
  const sum = (bases: Map<string, number>) => [...bases.values()].reduce((a, b) => a + b, 0)
  return [...found]
    .sort((a, b) => sum(b[1]) - sum(a[1]) || (a[0] < b[0] ? -1 : 1))
    .map(([word, bases]) => [word, [...bases].sort((a, b) => b[1] - a[1])[0]?.[0] ?? word])
}

/** Korean is analysed as stem+ending, and 하 or 되 makes a verb out of a noun. */
function koreanBase(base: string) {
  const [stem = '', next = ''] = base.split('+')
  return ['하', '되'].includes(next) ? stem + next : stem
}

function groups(words: string[], baseOf: (word: string) => string) {
  const all = new Map<string, Set<string>>()
  for (const word of words) all.set(baseOf(word), (all.get(baseOf(word)) ?? new Set()).add(word))
  return all
}

const [treebanks = '', lists = '', ...only] = process.argv.slice(2)
const percent = (n: number) => `${n > 0 ? '+' : ''}${(n * 100).toFixed(1)}%`
for (const { code, name } of LANGUAGES) {
  const list = join(lists, `${code}.tsv`)
  if ((only.length > 0 && !only.includes(code)) || !existsSync(list)) continue
  const forms = readForms(readFileSync(list, 'utf8'), code)
  const start = `UD_${NAMES[code] ?? `${name}-`}`
  for (const folder of readdirSync(treebanks).filter((f) => f.startsWith(start))) {
    const files = readdirSync(join(treebanks, folder)).filter((f) => /-(dev|test)\.conllu$/.test(f))
    const all = analysed(
      files.map((f) => join(treebanks, folder, f)),
      code,
    )
    const bases = new Map(all)
    for (const size of SIZES) {
      const words = all.slice(0, size).map(([word]) => word)
      if (words.length < size * 0.7) continue
      const right = groups(words, (word) => bases.get(word) as string)
      const listed = (word: string) => {
        const key = dictionaryKey(word, code)
        return forms.get(key) ?? key
      }
      const made = groups(words, listed)
      let together = 0
      let complete = 0
      for (const word of words) {
        const a = right.get(bases.get(word) as string) as Set<string>
        const b = made.get(listed(word)) as Set<string>
        const both = [...a].filter((w) => b.has(w)).length
        together += both / b.size / words.length
        complete += both / a.size / words.length
      }
      console.log(
        `${code} ${folder.slice(3)} ${words.length}: ${percent(made.size / right.size - 1)}, every form ${percent(words.length / right.size - 1)}, scores ${together.toFixed(2)} ${complete.toFixed(2)}`,
      )
    }
  }
}
