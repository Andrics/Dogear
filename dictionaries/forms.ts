// Packs the lists of dictionaries/forms.py, which say which word each form belongs to, and
// tries them out. `measure.ts` shows how well counting with them works.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type CatalogEntry,
  openDictionary,
  packDictionary,
  unpackBlock,
} from '../src/lib/dictfile.ts'
import { basesOf, groupingOf, type StoredForm } from '../src/lib/forms.ts'
import { LANGUAGES } from '../src/lib/languages.ts'
import { dictionaryKey } from '../src/lib/text.ts'

/** Forms that have to end up as one word. The last one of each has to stay a word of its own. */
export const CHECKS: Record<string, string> = {
  ca: 'menjar menja menjava | casa',
  cs: 'pes psa psi | dům',
  da: 'hund hunden hunde | hus',
  de: 'gehen geht ging | haus',
  el: 'σκύλος σκύλοι | σπίτι',
  en: 'go goes went gone | teacher',
  es: 'comer comía comieron | casa',
  fa: 'درخت درخت‌ها | خانه',
  fi: 'talo talon taloja | koira',
  fr: 'manger mangeait mangé | maison',
  hi: 'लड़का लड़के | घर',
  hu: 'kutya kutyát kutyák | ház',
  id: 'buku bukunya | rumah',
  it: 'mangiare mangiava mangiano | casa',
  nb: 'hund hunden hunder | hus',
  nl: 'hond honden | huis',
  pl: 'pies psa psy | dom',
  pt: 'comer comia comeram | casa',
  ro: 'casă case casei | câine',
  ru: 'собака собаку собаки | дом',
  sv: 'hund hunden hundar | hus',
  tr: 'ev evler evde | köpek',
  uk: 'собака собаку собаки | дім',
}

export function readForms(source: string, lang: string): Map<string, string> {
  const forms = new Map<string, string>()
  for (const line of source.split('\n')) {
    const [form = '', base = ''] = line.split('\t').map((word) => dictionaryKey(word, lang))
    if (form && base && form !== base && !forms.has(form)) forms.set(form, base)
  }
  return forms
}

export const packForms = (lang: string, forms: Map<string, string>) =>
  packDictionary<StoredForm>(lang, forms.size, [...forms])

/** Writes a file for every language into `to`. `from` holds the lists and the licences. */
export async function buildForms(from: string, to: string, problems: string[]) {
  const licences = join(from, 'licenses')
  const notice = readdirSync(licences)
    .sort()
    .map((name) => `${name}\n\n${readFileSync(join(licences, name), 'utf8')}`)
  writeFileSync(join(to, 'forms-notice.txt'), notice.join('\n\n----------\n\n'))

  const entries: CatalogEntry[] = []
  for (const { code: lang } of LANGUAGES.filter((l) => groupingOf(l.code) === 'list')) {
    const forms = readForms(readFileSync(join(from, `${lang}.tsv`), 'utf8'), lang)
    const data = packForms(lang, forms)
    const { header, blocks } = openDictionary(data)
    const [same = [], other = []] = (CHECKS[lang] ?? '').split(' | ').map((s) => s.split(' '))
    const bases = await basesOf(
      [...same, ...other],
      lang,
      header.blocks.map(([key]) => key),
      async (n) => unpackBlock<StoredForm>(blocks[n] as Uint8Array),
    )
    const base = new Set(same.map((word) => bases.get(word)))
    if (!CHECKS[lang] || base.size !== 1 || other.some((word) => base.has(bases.get(word)))) {
      problems.push(`${lang}: "${CHECKS[lang]}" became ${JSON.stringify([...bases])}`)
    }
    const sha256 = createHash('sha256').update(data).digest('hex')
    const file = `${lang}-forms-${sha256.slice(0, 10)}.dogear`
    writeFileSync(join(to, file), data)
    entries.push({ lang, file, size: data.length, sha256, words: forms.size })
    console.log(`${lang} forms  ${(data.length / 1e6).toFixed(1)} MB  ${forms.size} forms`)
  }
  return entries
}
