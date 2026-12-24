import { isStatus, newTerm, type Status, type Term } from './terms'
import { wordsOf } from './text'

/** Reads comma, semicolon or tab separated values, with quotes. */
export function parseDelimited(source: string): string[][] {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'))
  const separator = ['\t', ';', ','].find((s) => firstLine.includes(s)) ?? ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (c === '"' && cell === '') quoted = true
    else if (c === separator) {
      row.push(cell)
      cell = ''
    } else if (c === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

const COLUMNS = {
  text: /^(term|word|text|expression|front)$/i,
  meaning: /^(meaning|hint\s*1?|hints|translation|definition|back)$/i,
  status: /^(status|level|stage)$/i,
  context: /^(context|phrase|fragment|sentence|example)$/i,
  note: /^(notes?|comment)$/i,
}

/**
 * Reads a word list from a spreadsheet or another app. Columns are found by their
 * headings. Without headings, the first column is the word and the second its meaning.
 */
export function parseWordList(source: string, lang: string, now = Date.now()): Term[] {
  const rows = parseDelimited(source)
  const head = rows[0]?.map((c) => c.trim()) ?? []
  const column = (pattern: RegExp) => head.findIndex((c) => pattern.test(c))
  const hasHeadings = column(COLUMNS.text) !== -1
  const at = hasHeadings
    ? {
        text: column(COLUMNS.text),
        meaning: column(COLUMNS.meaning),
        status: column(COLUMNS.status),
        context: column(COLUMNS.context),
        note: column(COLUMNS.note),
      }
    : { text: 0, meaning: 1, status: 2, context: 3, note: 4 }

  const terms = new Map<string, Term>()
  for (const row of hasHeadings ? rows.slice(1) : rows) {
    const cell = (i: number) => (i >= 0 ? (row[i] ?? '').trim() : '')
    const text = cell(at.text)
    const parts = wordsOf(text, lang)
    if (parts.length === 0) continue
    const number = cell(at.status) === '' ? 1 : Number(cell(at.status))
    const status: Status = isStatus(number) ? number : 1
    const term = newTerm(
      {
        lang,
        text,
        parts,
        status,
        meaning: cell(at.meaning),
        context: cell(at.context),
        note: cell(at.note),
        // Learning words come up for review straight away, since nothing is known about them.
        due: status >= 1 && status <= 4 ? now : 0,
      },
      now,
    )
    terms.set(term.id, term)
  }
  return [...terms.values()]
}

/** Tab separated, which spreadsheets and Anki both read. */
export function formatWordList(terms: Term[]): string {
  const cell = (value: string) => {
    const flat = value.replace(/[\t\r\n]+/g, ' ')
    // A leading = + - or @ would be run as a formula by a spreadsheet.
    const safe = /^[=+\-@]/.test(flat) ? `'${flat}` : flat
    return safe.includes('"') ? `"${safe.replaceAll('"', '""')}"` : safe
  }
  const rows = terms.map((t) =>
    [t.text, t.meaning, String(t.status), t.context, t.note].map(cell).join('\t'),
  )
  return `${['term', 'meaning', 'status', 'context', 'note'].join('\t')}\n${rows.join('\n')}\n`
}
