// Reads the original dictionaries. Each is described at the place it comes from:
// https://github.com/scriptin/jmdict-simplified, https://cc-cedict.org/wiki/format:syntax
// and https://github.com/tatuylonen/wiktextract.
import type { StoredWord, WordClass } from '../src/lib/dictfile.ts'
import { dictionaryKey } from '../src/lib/text.ts'
import type { Collection } from './collection.ts'

const MAX_DEFINITIONS = 8
const MAX_LENGTH = 240

const shorten = (text: string) =>
  text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH).trimEnd()}…` : text

/** Groups definitions by part of speech, in the order they come. */
function senses(list: { pos: string; text: string }[]): StoredWord['s'] {
  const out: StoredWord['s'] = []
  for (const { pos, text } of list) {
    const definition = shorten(text.replace(/\s+/g, ' ').trim())
    if (!definition) continue
    const group = out.find((g) => g[0] === pos)
    if (!group) out.push([pos, definition])
    else if (group.length <= MAX_DEFINITIONS && !group.includes(definition, 1)) {
      group.push(definition)
    }
  }
  return out
}

// Japanese

interface Spelling {
  text: string
  common: boolean
  tags: string[]
  appliesToKanji?: string[]
}

export interface JMdict {
  tags: Record<string, string>
  words: {
    kanji: Spelling[]
    kana: Spelling[]
    sense: { partOfSpeech: string[]; misc: string[]; gloss: { text: string }[] }[]
  }[]
}

const JAPANESE_KINDS: [RegExp, string, WordClass?][] = [
  [/^v1/, 'ichidan verb', 'v1'],
  [/^v5/, 'godan verb', 'v5'],
  [/^vk$/, 'irregular verb', 'vk'],
  [/^vs/, 'suru verb', 'vs'],
  [/^adj-ix?$/, 'i-adjective', 'adj'],
  [/^adj-na$/, 'na-adjective'],
  [/^adj/, 'adjective'],
  [/^n(-.*)?$/, 'noun'],
  [/^pn$/, 'pronoun'],
  [/^adv/, 'adverb'],
  [/^prt$/, 'particle'],
  [/^ctr$/, 'counter'],
  [/^exp$/, 'expression'],
  [/^int$/, 'interjection'],
  [/^conj$/, 'conjunction'],
  [/^num$/, 'number'],
  [/^pref$/, 'prefix'],
  [/^suf$/, 'suffix'],
  [/^(aux|cop)/, 'auxiliary'],
]
const TRANSITIVITY = /^v[ti]$/

function japaneseKind(tags: string[], names: Record<string, string>): string {
  const kinds = tags
    .filter((tag) => !TRANSITIVITY.test(tag))
    .map((tag) => JAPANESE_KINDS.find(([test]) => test.test(tag))?.[1] ?? names[tag] ?? tag)
  return [...new Set(kinds)].join(', ')
}

export function readJMdict(source: JMdict, into: Collection) {
  const common = (word: JMdict['words'][number]) =>
    [...word.kanji, ...word.kana].some((s) => s.common)
  const words = [...source.words].sort((a, b) => Number(common(b)) - Number(common(a)))
  for (const { kanji, kana, sense } of words) {
    const written = kanji.find((k) => !k.tags.includes('sK'))?.text
    const readings = kana.filter(
      (k, i) =>
        !k.tags.includes('sk') &&
        (i === 0 || k.common) &&
        (!written || k.appliesToKanji?.some((a) => a === '*' || a === written)),
    )
    const spoken = (readings[0] ?? kana[0])?.text
    if (!spoken) continue
    const usuallyKana = sense[0]?.misc.includes('uk')
    const reading = usuallyKana
      ? written
      : readings
          .slice(0, 3)
          .map((r) => r.text)
          .join('、')
    const classes = JAPANESE_KINDS.flatMap(([test, , kind]) =>
      kind && sense.some((s) => s.partOfSpeech.some((tag) => test.test(tag))) ? [kind] : [],
    )
    const at = into.add({
      w: usuallyKana || !written ? spoken : written,
      ...(written && reading && { r: reading }),
      s: senses(
        sense.map((s) => ({
          pos: japaneseKind(s.partOfSpeech, source.tags),
          text: s.gloss.map((g) => g.text).join('; '),
        })),
      ),
      ...(classes.length > 0 && { c: classes }),
    })
    for (const { text } of [...kanji, ...kana]) into.refer(text, at)
  }
}

// Chinese

const TONES: Record<string, string> = {
  a: 'āáǎà',
  e: 'ēéěè',
  i: 'īíǐì',
  o: 'ōóǒò',
  u: 'ūúǔù',
  ü: 'ǖǘǚǜ',
}

/** Writes "ni3 hao3" as "nǐ hǎo". */
export function pinyin(numbered: string): string {
  return numbered
    .replace(/u:/g, 'ü')
    .replace(/U:/g, 'Ü')
    .replace(/([a-zü]+)([1-5])/giu, (_, syllable: string, tone: string) => {
      const lower = syllable.toLowerCase()
      // The mark goes on a or e, on the o of ou, and otherwise on the last vowel.
      const at = /[ae]/.test(lower)
        ? lower.search(/[ae]/)
        : lower.includes('ou')
          ? lower.indexOf('o')
          : Math.max(...[...'iouü'].map((v) => lower.lastIndexOf(v)))
      const marked = TONES[lower[at] ?? '']?.[Number(tone) - 1]
      if (!marked) return syllable
      const upper = syllable[at] !== lower[at]
      return (
        syllable.slice(0, at) + (upper ? marked.toUpperCase() : marked) + syllable.slice(at + 1)
      )
    })
}

export function readCedict(source: string, into: Collection) {
  const lines = source.split(/\r?\n/).flatMap((line) => {
    const parts = /^(\S+) (\S+) \[+([^\]]*)\]+ \/(.*)\/\s*$/.exec(line)
    if (line.startsWith('#') || !parts) return []
    const [, traditional, simplified, reading, definitions] = parts as unknown as string[]
    return [{ traditional, simplified, reading, definitions }] as Record<string, string>[]
  })
  // Names share their spelling with ordinary words, which are what a reader mostly meets.
  const isName = (l: Record<string, string>) => /^\p{Lu}/u.test(l.reading ?? '')
  lines.sort((a, b) => Number(isName(a)) - Number(isName(b)))
  for (const { traditional = '', simplified = '', reading = '', definitions = '' } of lines) {
    const at = into.add({
      w: simplified === traditional ? simplified : `${simplified} / ${traditional}`,
      r: pinyin(reading),
      s: senses(
        definitions.split('/').map((text) => ({
          pos: '',
          text: text.replace(/\[+([^\]]+)\]+/g, (_, inside: string) => ` (${pinyin(inside)})`),
        })),
      ),
    })
    into.refer(simplified, at)
    into.refer(traditional, at)
  }
}

// Everything else, from Wiktionary

interface Wiktextract {
  word?: string
  lang_code?: string
  pos?: string
  senses?: {
    glosses?: string[]
    tags?: string[]
    form_of?: { word?: string }[]
    alt_of?: { word?: string }[]
  }[]
  forms?: { form?: string; tags?: string[] }[]
}

/** What is kept of a Wiktionary entry while all languages are still mixed together. */
export type WiktionaryEntry = [
  word: string,
  pos: string,
  reading: string,
  definitions: string[],
  /** Definitions that only say which form of another word it is. */
  formDefinitions: string[],
  bases: string[],
  forms: string[],
]

const KINDS: Record<string, string> = {
  adj: 'adjective',
  adv: 'adverb',
  conj: 'conjunction',
  det: 'determiner',
  intj: 'interjection',
  num: 'number',
  phrase: 'phrase',
  prep: 'preposition',
  prep_phrase: 'phrase',
  pron: 'pronoun',
}
// Parts of an inflection table that aren't forms of the word.
const NOT_FORMS = new Set([
  'romanization',
  'table-tags',
  'inflection-template',
  'class',
  'auxiliary',
  'canonical',
])
// Tables start with the everyday forms. Finnish ones go on with every form for "my", "your" and
// so on, which would come to more than sixteen million.
const MOST_FORMS: Record<string, number> = { fi: 60 }
const NOT_WORDS = new Set(['character', 'symbol', 'punct', 'romanization'])

export function readWiktionaryLine(line: string): { code: string; entry: WiktionaryEntry } | null {
  const { word, lang_code: code, pos = '', senses = [], forms = [] }: Wiktextract = JSON.parse(line)
  if (!word || !code || NOT_WORDS.has(pos)) return null
  const definitions: string[] = []
  const formDefinitions: string[] = []
  const bases = new Set<string>()
  for (const { glosses, tags = [], form_of = [], alt_of = [] } of senses) {
    // The last is the most exact one. Those before it are the headings it falls under.
    const text = glosses?.at(-1)
    if (!text || tags.includes('no-gloss')) continue
    if (form_of.length > 0) formDefinitions.push(text)
    else definitions.push(text)
    for (const base of [...form_of, ...alt_of]) if (base.word) bases.add(base.word)
  }
  if (definitions.length + formDefinitions.length === 0) return null
  const written = new Set<string>()
  let reading = ''
  const most = MOST_FORMS[code] ?? 200
  for (const { form = '', tags = [] } of forms) {
    if (tags.length === 1 && tags[0] === 'romanization') reading ||= form
    if (tags.some((tag) => NOT_FORMS.has(tag))) continue
    if (form.length > 40 || !/^[\p{L}\p{M}'’-]+$/u.test(form) || !/\p{L}/u.test(form)) continue
    if (form !== word && written.size < most) written.add(form)
  }
  const kind = KINDS[pos] ?? pos.replaceAll('_', ' ')
  return {
    code,
    entry: [word, kind, reading, definitions, formDefinitions, [...bases], [...written]],
  }
}

/** Entries of the same word are put together, one part of speech after the other. */
export function readWiktionary(entries: WiktionaryEntry[], into: Collection) {
  const describe = (word: string, reading: string, list: { pos: string; text: string }[]) => ({
    w: word,
    ...(reading && { r: reading }),
    s: senses(list),
  })
  const words = new Map<string, { reading: string; list: { pos: string; text: string }[] }>()
  for (const [word, pos, reading, definitions] of entries) {
    if (definitions.length === 0) continue
    const list = definitions.map((text) => ({ pos, text }))
    const there = words.get(word)
    if (there) there.list.push(...list)
    else words.set(word, { reading, list })
  }
  for (const [word, { reading, list }] of words) into.add(describe(word, reading, list))
  for (const [word, pos, reading, , formDefinitions, bases, forms] of entries) {
    if (formDefinitions.length > 0) {
      const list = formDefinitions.map((text) => ({ pos, text }))
      into.addForm(word, describe(word, reading, list))
    }
    for (const base of bases) into.refer(word, [dictionaryKey(base, into.lang)])
    for (const form of forms) into.refer(form, [dictionaryKey(word, into.lang)])
  }
}
