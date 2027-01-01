// Reads the vocabulary of the TUFS Language Modules, which comes as database dumps, and puts its
// example sentences into sets, from short to long.

export interface SourceSentence {
  /** Its number, which is also in the name of its recording. */
  id: string
  text: string
  english?: string
}

/** The rows of a table in a PostgreSQL dump, by the names of their columns. */
export function readRows(dump: string, table: string): Record<string, string | null>[] {
  const from = dump.match(new RegExp(`^COPY (?:\\w+\\.)?${table} \\((.+)\\) FROM stdin;\n`, 'm'))
  if (!from) throw new Error(`The dump has no ${table}`)
  const columns = (from[1] as string).split(', ')
  const start = (from.index as number) + from[0].length
  const rows = dump.slice(start, dump.indexOf('\\.\n', start)).split('\n').slice(0, -1)
  const plain = (cell: string) =>
    cell.replace(/\\(.)/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' })[c as string] ?? c)
  return rows.map((row) => {
    const cells = row.split('\t')
    return Object.fromEntries(
      columns.map((name, i) => [name, cells[i] === '\\N' ? null : plain(cells[i] ?? '')]),
    )
  })
}

/** Japanese is written with spaces between the words there, which it never has elsewhere. */
export function tidy(text: string, lang: string): string {
  const line = text
    .replace(/[\u200e\u200f\u200b\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return lang === 'ja' ? line.replaceAll(' ', '') : line
}

/** Left from making the modules: empty fields, and sentences that were marked as no good. */
const isLeftover = (text: string) => !/\p{L}/u.test(text) || text === 'NULL' || /NG$|^NG/.test(text)

/** The example sentences of the vocabulary. The dumps also hold those of other modules. */
export function readSentences(dump: string, lang: string): SourceSentence[] {
  const shown = new Set(readRows(dump, 't_usage_inst_rel').map((row) => row.inst_id))
  const seen = new Set<string>()
  return readRows(dump, 't_instance').flatMap((row) => {
    const text = tidy(row.targetlanguage ?? '', lang)
    if (row.module_id !== 'vmod' || !shown.has(row.id ?? '') || isLeftover(text)) return []
    // Single words and what people would say twice.
    if (!/\s/.test(text) && !['ja', 'zh'].includes(lang)) return []
    if (seen.has(text)) return []
    seen.add(text)
    return [{ id: row.id as string, text }]
  })
}

/** A table of TALPCo: a number, then the sentence. */
export const readTranslations = (source: string) =>
  new Map(
    source.split(/\r?\n/).flatMap((line) => {
      const [id, text] = line.split('\t')
      return id && text?.trim() ? [[id, text.trim()] as const] : []
    }),
  )

const SIZE = 20

const letters = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

/** Sets of about the same size, with the shortest sentences first. */
export function makeSets<T extends SourceSentence>(sentences: T[]): T[][] {
  const sorted = sentences.toSorted(
    (a, b) => letters(a.text) - letters(b.text) || Number(a.id) - Number(b.id),
  )
  const count = Math.max(1, Math.round(sorted.length / SIZE))
  const at = (i: number) => Math.round((i * sorted.length) / count)
  return Array.from({ length: count }, (_, i) => sorted.slice(at(i), at(i + 1)))
}

/**
 * Which recordings don't fit their sentence, because they take far less or more time than others
 * of that length: cut off, silent at length, or of something else.
 */
export function oddOnes(sentences: { text: string; seconds: number }[]): Set<number> {
  const paces = sentences.map(({ text, seconds }) => seconds / (letters(text) + 8))
  const usual = paces.toSorted((a, b) => a - b)[paces.length >> 1] ?? 0
  return new Set(paces.flatMap((pace, i) => (pace < usual / 2.5 || pace > usual * 2.5 ? [i] : [])))
}
