// Corrections of where words begin and end. A correction says how some letters are cut into words:
// 東京都 as one word, or はなした as はな and した. It's kept by the letters, not by a place in a
// lesson, so that it holds everywhere and with every way of splitting. Corrections are applied in the
// order they were made, each to what the ones before it left, because that is what the person saw.
import type { AppDatabase } from '../db.ts'
import { type Ruby, romajiOf, toKatakana } from './morphemes.ts'
import { correctWith, normalizeWord, type Token } from './text.ts'

export interface Cut {
  /** `cutId` of the rest. */
  id: string
  lang: string
  /** In their stored form, see `normalizeWord`. */
  letters: string
  /** The words that the letters are cut into, or null when the correction was taken back. */
  parts: string[] | null
  /** Set when it only holds in this sentence. */
  sentence?: string
  /** When it was made. */
  at: number
}

export const cutId = (lang: string, letters: string, sentence?: string) =>
  [lang, letters, ...(sentence === undefined ? [] : [sentence])].join('|')

type Active = Cut & { parts: string[] }

interface Index {
  /** Everything that was ever corrected, also what was taken back. */
  all: Cut[]
  /** What holds now, by first letter, each with its place in the order. */
  active: Map<string, { cut: Active; order: number }[]>
}

const NONE: Cut[] = []
const indexes = new Map<string, Index>()

export const cutsOf = (lang: string): Cut[] => indexes.get(lang)?.all ?? NONE

const inOrder = (a: Cut, b: Cut) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Makes these the corrections of a language. The list stays the same one when nothing changed. */
export function setCuts(lang: string, cuts: Cut[]): Cut[] {
  const all = cuts.toSorted(inOrder)
  const before = cutsOf(lang)
  if (JSON.stringify(all) === JSON.stringify(before)) return before
  const active: Index['active'] = new Map()
  for (const [order, cut] of all.entries()) {
    if (!cut.parts) continue
    const [first = ''] = cut.letters
    active.set(first, [...(active.get(first) ?? []), { cut: cut as Active, order }])
  }
  indexes.set(lang, { all, active })
  return all
}

/** The corrections whose letters are somewhere in a text, in order. */
function within(text: string, lang: string): Active[] {
  const active = indexes.get(lang)?.active
  if (!active || active.size === 0) return []
  const letters = normalizeWord(text, lang)
  return [...new Set(letters)]
    .flatMap((letter) => active.get(letter) ?? [])
    .filter(({ cut }) => letters.includes(cut.letters))
    .sort((a, b) => a.order - b.order)
    .map(({ cut }) => cut)
}

/** Tells apart the ways a text is corrected. Empty when nothing in it is. */
export function cutsMark(text: string, lang: string): string {
  const cuts = within(text, lang).filter((c) => !c.sentence || text.includes(c.sentence))
  if (cuts.length === 0) return ''
  let hash = 5381
  for (const c of JSON.stringify(cuts.map((cut) => [cut.id, cut.parts]))) {
    hash = ((hash << 5) + hash + (c.codePointAt(0) as number)) | 0
  }
  return (hash >>> 0).toString(36)
}

const lettersOf = (token: Token, lang: string) => token.norm ?? normalizeWord(token.text, lang)

const characters = new Intl.Segmenter('und', { granularity: 'grapheme' })
/** What a person sees as single characters. */
export const charactersOf = (text: string) => Array.from(characters.segment(text), (s) => s.segment)

/** Where to cut a text so that its pieces are these, or null when they aren't in it. */
function ends(text: string, parts: string[], lang: string): number[] | null {
  const all = charactersOf(text)
  const found: number[] = []
  let at = 0
  let i = 0
  for (const part of parts) {
    const start = at
    while (i < all.length && normalizeWord(text.slice(start, at), lang) !== part) {
      at += (all[i++] as string).length
    }
    if (normalizeWord(text.slice(start, at), lang) !== part) return null
    found.push(at)
  }
  // What is left can only be something that can't be seen.
  found[found.length - 1] = text.length
  return found
}

const ALL_KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u
/** Particles that aren't said the way they are written. */
const PARTICLES: Record<string, string> = { は: 'wa', へ: 'e' }

/** Readings for new words, from the ones of the words they are made of, as far as those tell. */
function readingsOf(run: Token[], start: number, end: number): Pick<Token, 'ruby' | 'romaji'> {
  if (!run.some((t) => t.ruby || t.romaji)) return {}
  const ruby: Ruby[] = []
  const whole: Token[] = []
  let exact = true
  let at = 0
  for (const token of run) {
    const from = at
    at += token.text.length
    if (at <= start || from >= end) continue
    if (from >= start && at <= end) whole.push(token)
    else exact = false
    let place = from
    for (const [text, kana] of token.ruby ?? [[token.text] as Ruby]) {
      const cut = [Math.max(start, place), Math.min(end, place + text.length)] as const
      const inside = cut[0] === place && cut[1] === place + text.length
      place += text.length
      if (cut[0] >= cut[1]) continue
      // Nobody can tell which part of a reading belongs to which kanji.
      if (kana && !inside) return {}
      const last = ruby.at(-1)
      const piece = text.slice(cut[0] - (place - text.length), cut[1] - (place - text.length))
      if (kana) ruby.push([piece, kana])
      else if (last && !last[1]) last[0] += piece
      else ruby.push([piece])
    }
  }
  const kana = ruby.map(([text, above]) => above ?? text).join('')
  const romaji = exact
    ? whole.every((t) => t.romaji) && whole.map((t) => t.romaji).join('')
    : ALL_KANA.test(kana) && (PARTICLES[kana] ?? romajiOf(toKatakana(kana)))
  return { ...(ruby.some(([, above]) => above) && { ruby }), ...(romaji && { romaji }) }
}

/** The words of a run of tokens when it's cut like this, or null when that can't be done. */
function recut(run: Token[], cut: Active): Token[] | null {
  const text = run.map((t) => t.text).join('')
  let start = 0
  return (
    ends(text, cut.parts, cut.lang)?.map((end) => {
      const piece = text.slice(start, end)
      const token: Token = {
        text: piece,
        norm: /\p{L}/u.test(piece) ? normalizeWord(piece, cut.lang) : null,
        ...readingsOf(run, start, end),
        cut: cut.id,
      }
      start = end
      return token
    }) ?? null
  )
}

function apply(tokens: Token[], cut: Active): Token[] {
  const out: Token[] = []
  let changed = false
  for (let i = 0; i < tokens.length; ) {
    let letters = ''
    let end = i
    while (end < tokens.length && letters.length < cut.letters.length) {
      const next = letters + lettersOf(tokens[end] as Token, cut.lang)
      if (!cut.letters.startsWith(next)) break
      letters = next
      end++
    }
    const run = tokens.slice(i, end)
    const same =
      run.length === cut.parts.length &&
      run.every((t, n) => lettersOf(t, cut.lang) === cut.parts[n])
    const made = letters === cut.letters && !same ? recut(run, cut) : null
    if (made) changed = true
    out.push(...(made ?? [tokens[i] as Token]))
    i = made ? end : i + 1
  }
  return changed ? out : tokens
}

/** The words of a sentence with the corrections in it. */
export function correct(tokens: Token[], text: string, lang: string): Token[] {
  const trimmed = text.trim()
  return within(text, lang)
    .filter((cut) => cut.sentence === undefined || cut.sentence === trimmed)
    .reduce(apply, tokens)
}
correctWith(correct)

/** Every way in which corrections can cut a saved word, wherever they hold. */
export function recuts(tokens: Token[], lang: string): Token[][] {
  const cuts = within(tokens.map((t) => t.text).join(''), lang)
  if (cuts.length === 0) return []
  const everywhere = cuts.filter((cut) => cut.sentence === undefined)
  const ways = [everywhere]
  for (const only of cuts) if (only.sentence !== undefined) ways.push([...everywhere, only])
  return ways.map((way) => way.reduce(apply, tokens)).filter((now) => now !== tokens)
}

/** All words that corrections make. */
export const madeWords = (lang: string) =>
  new Set([...(indexes.get(lang)?.active.values() ?? [])].flat().flatMap(({ cut }) => cut.parts))

// Words can only be joined when nothing but these is between them.
const JOINABLE = /^[\p{L}\p{M}\p{N}\p{Pd}\u00AD\u200B-\u200F\u2060'’ʼ＇·・]+$/u
/** How many words before and after the selected ones can be joined to them. */
const AROUND = 2

export interface Stretch {
  /** Its first token in the sentence. */
  from: number
  tokens: Token[]
  /** Its characters, and before which of them it's cut now. The first one never is. */
  characters: string[]
  cuts: boolean[]
}

/** The selected words with the ones next to them, or null when there is nothing to correct. */
export function stretchOf(tokens: Token[], from: number, to: number): Stretch | null {
  const joinable = (i: number) => JOINABLE.test(tokens[i]?.text ?? '')
  for (let i = from; i <= to; i++) if (!joinable(i)) return null
  let first = from
  let last = to
  while (from - first < AROUND && joinable(first - 1)) first--
  while (last - to < AROUND && joinable(last + 1)) last++
  const run = tokens.slice(first, last + 1)
  const cuts: boolean[] = []
  const all: string[] = []
  for (const { text } of run) {
    for (const [i, character] of charactersOf(text).entries()) {
      cuts.push(i === 0 && all.length > 0)
      all.push(character)
    }
  }
  return all.length < 2 ? null : { from: first, tokens: run, characters: all, cuts }
}

/** The smallest correction that cuts a stretch like this, or null when it already is. */
export function correctionFor(
  { tokens, characters, cuts }: Stretch,
  wanted: boolean[],
  lang: string,
): (Pick<Cut, 'letters' | 'parts'> & { parts: string[]; replaced: Token[] }) | null {
  const changed = wanted.flatMap((cut, i) => (cut !== cuts[i] ? [i] : []))
  const [first] = changed
  const last = changed.at(-1)
  if (first === undefined || last === undefined) return null
  // Whole words of now, since a correction is found again by where they begin and end.
  let start = first - 1
  while (!cuts[start] && start > 0) start--
  let end = last + 1
  while (end < cuts.length && !cuts[end]) end++

  const parts: string[] = []
  let part = ''
  for (let i = start; i < end; i++) {
    if (i > start && wanted[i]) {
      parts.push(part)
      part = ''
    }
    part += characters[i]
  }
  parts.push(part)
  const before = cuts.slice(0, start + 1).filter(Boolean).length
  const replaced = tokens.slice(
    before,
    before + 1 + cuts.slice(start + 1, end).filter(Boolean).length,
  )
  return {
    letters: replaced.map((t) => lettersOf(t, lang)).join(''),
    parts: parts.map((p) => normalizeWord(p, lang)),
    replaced,
  }
}

const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function isCut(v: Partial<Cut> | null): v is Cut {
  return (
    !!v &&
    typeof v.lang === 'string' &&
    typeof v.letters === 'string' &&
    v.letters !== '' &&
    (v.sentence === undefined || typeof v.sentence === 'string') &&
    v.id === cutId(v.lang, v.letters, v.sentence) &&
    number(v.at) &&
    (v.parts === null ||
      (Array.isArray(v.parts) &&
        v.parts.every((p) => typeof p === 'string' && p !== '') &&
        v.parts.join('') === v.letters))
  )
}

/** The latest change wins. Every device decides a tie the same way. */
export function isNewerCut(theirs: Cut, mine: Cut | undefined): boolean {
  if (!mine || theirs.at !== mine.at) return theirs.at > (mine?.at ?? -1)
  return JSON.stringify(theirs.parts) > JSON.stringify(mine.parts)
}

/** Brings corrections in. Returns how many changed. */
export async function mergeCuts(db: AppDatabase, cuts: Cut[]): Promise<number> {
  if (cuts.length === 0) return 0
  return db.transaction('rw', db.cuts, async () => {
    const mine = await db.cuts.bulkGet(cuts.map((c) => c.id))
    const changed = cuts.filter((c, i) => isNewerCut(c, mine[i]))
    // Writing nothing would still count as a change to whoever is watching the table.
    if (changed.length > 0) await db.cuts.bulkPut(changed)
    return changed.length
  })
}

/** Reads the corrections of a backup file. Files from before there were any have none. */
export function readCuts(source: string): Cut[] {
  const list: unknown = JSON.parse(source)?.corrections ?? []
  if (!Array.isArray(list) || !list.every(isCut)) {
    throw new Error('This backup file is damaged, so nothing was imported.')
  }
  return list
}
