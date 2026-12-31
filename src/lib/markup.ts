// Turns the markup in other people's dictionaries into lines of plain text. Nothing of it is
// ever shown as HTML. This runs in a worker, which has no parser for HTML.

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  middot: '·',
  bull: '•',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
}

function decode(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, ten, hex, name) => {
    if (name) return NAMED[name] ?? all
    const code = ten ? Number(ten) : Number.parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
}

const tidy = (text: string): string[] =>
  text
    .split(/[\n\r\u2028\u2029]+/)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: old dictionaries have them
    .map((line) => line.replace(/[\s\u0000-\u001f]+/g, ' ').trim())
    .filter((line) => /[\p{L}\p{N}]/u.test(line))

const HIDDEN = /<(script|style|rt|rp|head|audio|video|rref)\b[^>]*>.*?<\/\1\s*>|<!--.*?-->/gis
const BREAKS =
  /<\/?(?:br|p|div|li|ul|ol|dl|dt|dd|tr|table|h[1-6]|blockquote|section|article|hr|def|ar|ex)\b[^>]*>/gi

/** Lines of text from HTML, XDXF or Pango, all of which look alike for this purpose. */
export function linesOfMarkup(source: string): string[] {
  return tidy(
    decode(
      source
        .replace(HIDDEN, '')
        // XDXF repeats the word itself in <k>.
        .replace(/<k>.*?<\/k>/gis, '')
        .replace(BREAKS, '\n')
        .replace(/<\/?[a-z][^>]*>/gi, ''),
    ),
  )
}

/** Lines of plain text. Some dictionaries break and indent long lines, which are joined again. */
export function linesOfText(source: string): string[] {
  const lines: string[] = []
  let before = 0
  for (const line of source.split(/\r?\n/)) {
    const goesOn = before > 50 && /^\s+(?!\s|\d+\s?[:.)]|[-•*[])/.test(line)
    if (goesOn) lines.push(`${lines.pop()} ${line.trim()}`)
    else lines.push(line)
    before = line.length
  }
  return tidy(lines.join('\n'))
}

/** Leaves out the Japanese names that JMdict gives next to the English ones. */
export const kindOfWord = (name: unknown): string =>
  String(name ?? '').replace(/ \((?:common|futsuumeishi|keiyoushi)\)/g, '')

export interface Meaning {
  partOfSpeech: string
  lines: string[]
}

interface Node {
  tag?: unknown
  content?: unknown
  title?: unknown
  data?: { content?: unknown; class?: unknown; category?: unknown }
}

/** Parts around a meaning: where it came from, how else it is written, examples and notes. */
const ASIDE =
  /attribution|backlink|forms|example|extra-info|preamble|etymology|grammar-content|summary|xref|antonym|footnote/i
const BLOCKS = new Set(['div', 'p', 'li', 'ul', 'ol', 'tr', 'table', 'details', 'summary', 'br'])

/**
 * Reads the laid-out definitions of Yomitan dictionaries. Every dictionary makes up its own
 * names for the parts, so what is known to be beside the point is left out, unless nothing
 * would remain.
 */
export function meaningsOf(content: unknown): Meaning[] {
  const short = gather(content, false)
  return short.length > 0 ? short : gather(content, true)
}

function gather(content: unknown, everything: boolean): Meaning[] {
  const meanings: Meaning[] = []
  let text = ''
  let partOfSpeech = ''
  const close = () => {
    const lines = tidy(text)
    text = ''
    if (lines.length === 0) return
    const last = meanings.at(-1)
    if (last?.partOfSpeech === partOfSpeech) last.lines.push(...lines)
    else meanings.push({ partOfSpeech, lines })
  }
  /** `joined` is set inside a list of words that mean the same, which belong on one line. */
  const walk = (part: unknown, joined: boolean) => {
    if (typeof part === 'string') {
      text += part
      return
    }
    if (Array.isArray(part)) {
      for (const child of part) walk(child, joined)
      return
    }
    if (typeof part !== 'object' || part === null) return
    const { tag, content, title, data } = part as Node
    if (tag === 'rt' || tag === 'rp' || tag === 'img') return
    const name = String(data?.content ?? '')
    if (!everything) {
      if (tag === 'summary' || ASIDE.test(name)) return
      if (data?.class === 'tag' || name === 'tag') {
        if (name === 'part-of-speech-info' || data?.category === 'partOfSpeech') {
          // Several in a row describe the same meaning.
          const kind = kindOfWord(title || content)
          if (text.trim() || fresh) {
            close()
            partOfSpeech = kind
          } else if (!partOfSpeech.split(', ').includes(kind)) {
            partOfSpeech = partOfSpeech ? `${partOfSpeech}, ${kind}` : kind
          }
          fresh = false
        }
        return
      }
    }
    if (name === 'glossary' && Array.isArray(content)) {
      text += '\n'
      content.forEach((child, i) => {
        if (i > 0) text += '; '
        walk(child, true)
      })
      text += '\n'
      fresh = true
      return
    }
    const block = !joined && BLOCKS.has(String(tag))
    if (block) text += '\n'
    else if (tag === 'td' || tag === 'th') text += ' '
    walk(content, joined)
    if (block) text += '\n'
    if (text.trim()) fresh = true
  }
  /** Something was said since the last part of speech, so the next one starts anew. */
  let fresh = false
  walk(content, false)
  close()
  return meanings
}
