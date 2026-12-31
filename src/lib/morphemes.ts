// Turns the small pieces that a Japanese analyser finds into words a learner would look up, and
// works out how each is read: 食べ + まし + た becomes 食べました, with た above 食.

/** What the analyser says about a piece, in the terms of the IPADIC dictionary. */
export interface Morpheme {
  surface: string
  /** Part of speech, three subclasses, how it bends, in which form, base, reading, pronunciation. */
  details: string[]
}

/** A stretch of text, with its kana when it has kanji. */
export type Ruby = [text: string, kana?: string]

export interface Word {
  text: string
  /** Only for words with kanji whose reading is known. */
  ruby?: Ruby[]
  romaji?: string
}

/** Raised when words are split differently than before, so that lessons are split again. */
export const RULES = 1

const KANJI = /[\p{Script=Han}々〆ヶ]/u
const KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u

export const hasKanji = (text: string) => KANJI.test(text)

export const toHiragana = (text: string) =>
  text.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
export const toKatakana = (text: string) =>
  text.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))

// Endings that belong to the verb or adjective before them. です and だ stand on their own.
const ENDINGS = new Set(['ます', 'た', 'ない', 'たい', 'ぬ', 'ん', 'う', 'よう', 'たがる'])
const CONNECTORS = new Set(['て', 'で', 'ば', 'ちゃ', 'じゃ', 'ながら', 'たり', 'だり'])
// Helper verbs that say little on their own. しまう, みる and the like stay words to look up.
const HELPERS = new Set(['いる', 'てる', 'でる', 'ちゃう', 'じゃう', 'ちまう', 'とく', 'どく'])

const BENDS = new Set(['動詞', '形容詞', '助動詞'])

function continues(before: Morpheme, now: Morpheme): boolean {
  const [kind, subclass, group] = now.details
  const [kindBefore, subclassBefore] = before.details
  if (subclass === '数' && subclassBefore === '数') {
    return hasKanji(before.surface) && hasKanji(now.surface)
  }
  const particle = kindBefore === '助詞' && CONNECTORS.has(before.surface)
  const bends = BENDS.has(kindBefore ?? '')
  const base = now.details[6] ?? ''
  if (kind === '動詞' && subclass === '非自立' && HELPERS.has(base)) return bends || particle
  if (!bends) return false
  if (kind === '助動詞') return ENDINGS.has(base) || now.details[4] === '特殊・タ'
  if (kind === '動詞') return subclass === '接尾' || (subclass === '非自立' && base === 'すぎる')
  if (kind === '助詞') return subclass !== '格助詞' && CONNECTORS.has(now.surface)
  // 食べそう, 高さ
  if (kind !== '名詞' || subclass !== '接尾') return false
  return now.surface === 'そう' ? group === '助動詞語幹' : now.surface === 'さ'
}

const literally = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** Puts the kana above the kanji only: 取り引き with とりひき is 取(と) り 引(ひ) き. */
export function rubyOf(text: string, reading: string): Ruby[] {
  const kana = toHiragana(reading)
  if (!hasKanji(text)) return [[text]]
  const runs = text.match(/[\p{Script=Han}々〆ヶ]+|[^\p{Script=Han}々〆ヶ]+/gu) ?? []
  const pattern = runs.map((run) => (hasKanji(run) ? '(.+?)' : literally(toHiragana(run))))
  const found = new RegExp(`^${pattern.join('')}$`, 'u').exec(kana)
  if (!found) return [[text, kana]]
  let group = 0
  return runs.map((run) => (hasKanji(run) ? [run, found[++group] as string] : [run]))
}

const ROMAJI: Record<string, string> = {}
const row = (consonant: string, kana: string, vowels = 'aiueo') => {
  for (const [i, c] of [...kana].entries()) ROMAJI[c] = consonant + vowels[i]
}
row('', 'アイウエオ')
row('', 'ァィゥェォ')
row('k', 'カキクケコ')
row('g', 'ガギグゲゴ')
row('s', 'サシスセソ')
row('z', 'ザジズゼゾ')
row('t', 'タチツテト')
row('d', 'ダヂヅデド')
row('n', 'ナニヌネノ')
row('h', 'ハヒフヘホ')
row('b', 'バビブベボ')
row('p', 'パピプペポ')
row('m', 'マミムメモ')
row('r', 'ラリルレロ')
row('y', 'ヤユヨ', 'auo')
row('y', 'ャュョ', 'auo')
row('w', 'ワヮ', 'aa')
Object.assign(ROMAJI, {
  シ: 'shi',
  チ: 'chi',
  ツ: 'tsu',
  フ: 'fu',
  ジ: 'ji',
  ヂ: 'ji',
  ヅ: 'zu',
  ヰ: 'i',
  ヱ: 'e',
  ヲ: 'o',
  ヴ: 'vu',
  ヵ: 'ka',
  ヶ: 'ke',
})
const LONG: Record<string, string> = { a: 'ā', i: 'ī', u: 'ū', e: 'ē', o: 'ō' }

/** Hepburn romaji of katakana, where ー stands for every long vowel. */
export function romajiOf(kana: string): string {
  let out = ''
  let doubled = false
  let n = false
  for (const c of kana) {
    if (c === 'ッ') {
      doubled = true
      continue
    }
    if (c === 'ー') {
      const last = out.at(-1) ?? ''
      out = out.slice(0, -1) + (LONG[last] ?? last)
      continue
    }
    if (c === 'ン') {
      out += 'n'
      n = true
      continue
    }
    let part = ROMAJI[c]
    if (part === undefined) return ''
    const small = /[ャュョァィゥェォヮ]/.test(c)
    if (small && /[iueo]$/.test(out)) {
      // キャ is kya, but シャ is sha and ティ is ti.
      const before = out.slice(0, -1)
      const soft = /(?:sh|ch|j)$/.test(before)
      if (/[ャュョ]/.test(c)) {
        out = soft ? before : `${before}y`
        part = part.slice(1)
      } else {
        out = out === 'u' || out.endsWith("n'u") ? `${before}w` : before
      }
    } else if (n && /^[aiueoy]/.test(part)) {
      out += "'"
    }
    if (doubled) out += part.startsWith('ch') ? 't' : /^[^aiueo]/.test(part) ? part[0] : ''
    doubled = false
    n = false
    out += part
  }
  return out
}

/** Kana to make romaji from. は as a particle is ワ, and 東京 is トーキョー. */
function spokenKana({ surface, details }: Morpheme): string {
  // The う of でしょう and 話そう only makes the sound before it longer.
  if (details[0] === '助動詞' && surface === 'う') return 'ー'
  const reading = details[7]
  const spoken = details[8]
  if (!reading || !spoken || reading === '*' || spoken === '*') {
    return KANA.test(surface) ? toKatakana(surface) : ''
  }
  if (reading.length !== spoken.length) return spoken
  // 先生 is written sensei, and 小さい chiisai.
  return [...spoken].map((c, i) => (c === 'ー' && reading[i] === 'イ' ? 'イ' : c)).join('')
}

function joined(pieces: Morpheme[]): Word {
  const text = pieces.map((p) => p.surface).join('')
  const ruby: Ruby[] = []
  let above = false
  for (const { surface, details } of pieces) {
    const reading = details[7]
    const known = reading && reading !== '*'
    for (const part of known ? rubyOf(surface, reading) : [[surface] as Ruby]) {
      const last = ruby.at(-1)
      if (part[1]) above = true
      if (last && !last[1] && !part[1]) last[0] += part[0]
      else ruby.push(part)
    }
  }
  const spoken = pieces.map(spokenKana)
  const romaji = spoken.every(Boolean) ? romajiOf(spoken.join('')) : ''
  return { text, ...(above && { ruby }), ...(romaji && { romaji }) }
}

/**
 * The form a dictionary lists: 食べる for 食べました. Anything that isn't one bent word is
 * returned as it is.
 */
export function baseOf(text: string, morphemes: Morpheme[]): string {
  const [first] = morphemes
  if (!first || !BENDS.has(first.details[0] ?? '')) return text
  if (wordsFrom(text, morphemes).length !== 1) return text
  const base = first.details[6]
  return base && base !== '*' ? base : text
}

/**
 * Joins the pieces of `text` into words. Together they are the text again, spaces and
 * punctuation included.
 */
export function wordsFrom(text: string, morphemes: Morpheme[]): Word[] {
  const words: Word[] = []
  let open: Morpheme[] = []
  let at = 0
  const close = () => {
    if (open.length > 0) words.push(joined(open))
    open = []
  }
  for (const piece of morphemes) {
    const start = text.indexOf(piece.surface, at)
    if (start < 0) throw new Error('The analyser changed the text.')
    const before = open.at(-1)
    if (start > at || !before || !continues(before, piece)) close()
    if (start > at) words.push({ text: text.slice(at, start) })
    if (piece.details[0] === '記号') {
      close()
      words.push({ text: piece.surface })
    } else {
      open.push(piece)
    }
    at = start + piece.surface.length
  }
  close()
  if (at < text.length) words.push({ text: text.slice(at) })
  return words
}
