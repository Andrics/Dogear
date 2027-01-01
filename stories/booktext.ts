// Reads the texts of classic books: Project Gutenberg, Aozora Bunko and Wikisource.

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  shy: '',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  zwnj: '\u200c',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  laquo: '«',
  raquo: '»',
}

const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&(\w+);/g, (whole, name) => NAMED[name] ?? whole)

const tidy = (paragraph: string) => paragraph.replace(/\s+/g, ' ').trim()
const isText = (paragraph: string) => /[\p{L}\p{N}]/u.test(paragraph)

/** The paragraphs of a plain text from Project Gutenberg, without what it adds itself. */
export function readGutenberg(source: string, unspaced = false): string[] {
  const text = source.replace(/\r\n?/g, '\n').replace(/^\ufeff/, '')
  const start = text.search(/^\*\*\* ?START OF .*$/m)
  const end = text.search(/^\*\*\* ?END OF .*$/m)
  if (start < 0 || end < start) throw new Error('This is not a text from Project Gutenberg')
  return (
    text
      .slice(text.indexOf('\n', start), end)
      .replace(/\[(?:Illustration|Ilustraci[oó]n|Illustrazione|Kuva|Afbeelding)[^\]]*\]/gi, '')
      .replace(/\[(?:Note|Nota|Footnote|Fußnote|Voetnoot)[^\]]*\]/gi, '')
      // A new page can be in the middle of a sentence.
      .replace(/\s*\n *Page \d+ *\n\s*(?=\p{Ll})/gu, '\n')
      .replace(/^ *Page \d+ *$/gm, '')
      .replace(/ ?[[({]\d{1,3}[\])}]/g, '')
      .replace(/[_=]([^_=\n]+(?:\n[^_=\n]+)*)[_=]/g, '$1')
      .replace(/\^(o|a)\b/g, (_, letter) => (letter === 'o' ? 'º' : 'ª'))
      .replace(/ ?--+ ?/g, (dash) => (dash.startsWith(' ') ? ' — ' : '—'))
      .split(/\n\s*\n/)
      .map((p) => (unspaced ? p.replace(/\s+/g, '') : tidy(p)))
      .filter(isText)
  )
}

/** The paragraphs of a page from Aozora Bunko, without the readings above the words. */
export function readAozora(source: string, findLetter: FindLetter): string[] {
  const from = source.indexOf('<div class="main_text">')
  const to = source.indexOf('<div class="bibliographical_information">')
  if (from < 0 || to < from) throw new Error('This is not a book from Aozora Bunko')
  return (
    source
      .slice(from, to)
      .replace(/<(rp|rt)>.*?<\/\1>/g, '')
      .replace(/<span class="notes">.*?<\/span>/g, '')
      // Rare letters are pictures, and most of them say which letter of Unicode it is.
      .replace(/<img[^>]*alt="([^"]*)"[^>]*>/g, (_, alt: string) => {
        const code = alt.match(/U\+([\dA-F]{4,5})/i)
        const row = alt.match(/([12])-(\d+)-(\d+)/)
        return code
          ? String.fromCodePoint(Number.parseInt(code[1] as string, 16))
          : row
            ? findLetter(Number(row[1]), Number(row[2]), Number(row[3]))
            : ''
      })
      .split(/<br ?\/?>|<\/?div[^>]*>|<\/?h\d[^>]*>|\n/)
      .map((p) => plain(p).replace(/\s+/g, ''))
      .filter(isText)
  )
}

/** A letter by its place in JIS X 0213: the plane, row and cell. */
export type FindLetter = (plane: number, row: number, cell: number) => string

/** The paragraphs of a page from Wikisource, as its programs give it. */
export function readWikisource(html: string): string[] {
  let text = html
    .replace(/<(style|script|sup|table)\b[^>]*>[\s\S]*?<\/\1>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(
      /<span[^>]*class="[^"]*(?:pagenum|ws-pagenum|mw-editsection|numeropagina|PageNumber|noprint)[^"]*"[^>]*>(?:[^<]|<(?!\/?span)[^>]*>|<span[^>]*>(?:[^<]|<(?!\/?span)[^>]*>)*<\/span>)*<\/span>/g,
      '',
    )
  // Poems and headings have paragraphs of their own.
  text = text.replace(/<br ?\/?>/g, '\n').replace(/<\/(p|h\d|dd|dt|li|div)>/g, '\n\n')
  return text
    .split(/\n\s*\n/)
    .map((p) => tidy(plain(p)))
    .filter(isText)
}
