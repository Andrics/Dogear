import { language } from './languages.ts'

export interface Sense {
  partOfSpeech: string
  definitions: string[]
}

export interface Entry {
  word: string
  /** How it is read, such as kana or pinyin. */
  reading?: string
  senses: Sense[]
}

/** An answer from Wiktionary. */
export interface Lookup {
  /** The headword the senses belong to. */
  word: string
  senses: Sense[]
  /** Set when the word is an inflected form, with the senses of its base form. */
  base?: Entry
}

type Fetch = (url: string) => Promise<Response>

/** Turns dictionary HTML into plain text. Nothing from the network is ever rendered as HTML. */
export function plainText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const el of doc.querySelectorAll('style, script, link, .maintenance-line')) el.remove()
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function baseForm(html: string): string | null {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const link = doc.querySelector('.form-of-definition-link a, .form-of-definition-link')
  return link?.textContent?.trim() || null
}

/** Reads the answer of English Wiktionary's definition endpoint. */
export function parseWiktionary(
  data: unknown,
  lang: string,
): { senses: Sense[]; base: string | null } {
  const senses: Sense[] = []
  let base: string | null = null
  if (typeof data !== 'object' || data === null) return { senses, base }
  const { wiktionary, code } = language(lang)
  for (const key of wiktionary ?? [code]) {
    const entries = (data as Record<string, unknown>)[key]
    if (!Array.isArray(entries)) continue
    for (const entry of entries) {
      const definitions: string[] = []
      for (const item of Array.isArray(entry?.definitions) ? entry.definitions : []) {
        if (typeof item?.definition !== 'string') continue
        const text = plainText(item.definition)
        if (text && !definitions.includes(text)) definitions.push(text)
        base ??= baseForm(item.definition)
      }
      if (definitions.length > 0) {
        senses.push({ partOfSpeech: String(entry.partOfSpeech ?? ''), definitions })
      }
    }
  }
  return { senses, base }
}

async function fetchEntry(word: string, lang: string, get: Fetch) {
  const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word.replaceAll(' ', '_'))}`
  const response = await get(url)
  if (response.status === 404) return { senses: [], base: null }
  if (!response.ok) throw new Error(`The dictionary answered with an error (${response.status}).`)
  return parseWiktionary(await response.json(), lang)
}

/**
 * Looks a word up in Wiktionary. The stored form is lower case, so the spellings
 * that would be headwords are tried in turn ("Hund" for German "hund").
 */
export async function lookUp(
  text: string,
  norm: string,
  lang: string,
  get: Fetch = (url) => fetch(url),
): Promise<Lookup> {
  const capital = norm.charAt(0).toLocaleUpperCase(lang) + norm.slice(1)
  const spellings = [...new Set(lang === 'de' ? [text, capital, norm] : [norm, text, capital])]
  for (const word of spellings) {
    const entry = await fetchEntry(word, lang, get)
    if (entry.senses.length === 0) continue
    const result: Lookup = { word, senses: entry.senses }
    if (entry.base && entry.base !== word) {
      try {
        const base = await fetchEntry(entry.base, lang, get)
        if (base.senses.length > 0) result.base = { word: entry.base, senses: base.senses }
      } catch {
        // The inflected form alone is still a useful answer.
      }
    }
    return result
  }
  return { word: norm, senses: [] }
}

const MYMEMORY_CODES: Record<string, string> = { zh: 'zh-CN', nb: 'nb-NO' }
/** The service refuses longer requests. */
const MAX_BYTES = 500

export async function translate(
  text: string,
  from: string,
  to: string,
  get: Fetch = (url) => fetch(url),
): Promise<string> {
  if (new TextEncoder().encode(text).length > MAX_BYTES) {
    throw new Error('That sentence is too long for the free translation service.')
  }
  const pair = `${MYMEMORY_CODES[from] ?? from}|${MYMEMORY_CODES[to] ?? to}`
  const response = await get(
    `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(pair)}`,
  )
  if (response.status === 429) throw new Error("Today's free translations are used up.")
  if (!response.ok) throw new Error('The translation service is not answering.')
  const data = await response.json()
  const translated = data?.responseData?.translatedText
  // The service reports some failures as text inside a successful answer.
  if (Number(data?.responseStatus) !== 200 || typeof translated !== 'string') {
    throw new Error(
      "The translation service couldn't translate this. Its daily limit may be used up.",
    )
  }
  return plainText(translated)
}

export function dictionaryLinks(text: string, from: string, to: string) {
  const q = encodeURIComponent(text)
  const links = [
    { name: 'Wiktionary', url: `https://en.wiktionary.org/wiki/${q}` },
    {
      name: 'Google Translate',
      url: `https://translate.google.com/?sl=${from}&tl=${to}&op=translate&text=${q}`,
    },
  ]
  if (from === 'ja') links.push({ name: 'Jisho', url: `https://jisho.org/search/${q}` })
  if (['es', 'fr', 'it', 'pt', 'de'].includes(from) && to === 'en') {
    links.push({ name: 'WordReference', url: `https://www.wordreference.com/${from}en/${q}` })
  }
  return links
}
