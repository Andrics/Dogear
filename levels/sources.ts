import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hasLevels } from '../src/lib/difficulty.ts'
import { LANGUAGES } from '../src/lib/languages.ts'

export const LEVELLED = LANGUAGES.map((l) => l.code).filter(hasLevels)

/** The most common words come first. Chinese has a list for each way of writing it. */
export function wordLists(from: string, lang: string): string[][] {
  const names: Record<string, string[]> = {
    nb: ['no'],
    pt: ['pt_br', 'pt'],
    zh: ['zh_cn', 'zh_tw'],
  }
  // The short lists were only made for languages with more than 50,000 words.
  const size = ['hi', 'ja'].includes(lang) ? 'full' : '50k'
  return (names[lang] ?? [lang]).map((name) =>
    readFileSync(join(from, 'words', 'content', '2018', name, `${name}_${size}.txt`), 'utf8')
      .split('\n')
      .flatMap((line) => line.split(' ')[0] || []),
  )
}

const NEWS: Record<string, string> = {
  ar: 'arb',
  ca: 'cat',
  cs: 'ces',
  da: 'dan',
  de: 'deu',
  el: 'ell',
  es: 'spa',
  fa: 'fas',
  fi: 'fin',
  fr: 'fra',
  he: 'heb',
  hi: 'hin',
  hu: 'hun',
  id: 'ind',
  it: 'ita',
  ja: 'jpn',
  ko: 'kor',
  nb: 'nob',
  nl: 'nld',
  pl: 'pol',
  pt: 'por-BR',
  ro: 'ron',
  ru: 'rus',
  sv: 'swe',
  tr: 'tur',
  uk: 'ukr',
  zh: 'zho-CN',
}

/** The same 123 news articles in every language, by name. */
export function newsArticles(from: string, lang: string, name = NEWS[lang]): Map<string, string> {
  const read = (...path: string[]) =>
    readFileSync(join(from, 'news', ...path), 'utf8')
      .replace(/\n$/, '')
      .split('\n')
  const names = read('DOCUMENT_IDS.tsv')
  const lines = read('NTREX-128', `newstest2019-${lang === 'en' ? 'src.eng' : `ref.${name}`}.txt`)
  const articles = new Map<string, string>()
  for (const [i, line] of lines.entries()) {
    const article = (names[i] ?? '').trim()
    articles.set(article, `${articles.get(article) ?? ''}${line.trim()}\n`)
  }
  return articles
}
