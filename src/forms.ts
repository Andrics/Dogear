// The lists of word forms people can download, and counting known words with them.
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { db, type StoredForms } from './db'
import { download, fetchOffer, getCatalog, keep, letGo } from './dictionaries'
import { unpackBlock } from './lib/dictfile'
import { basesOf, countBases, groupingOf, type StoredForm } from './lib/forms'
import { language } from './lib/languages'
import { knownWords, type Term } from './lib/terms'
import { dictionaryForms, useSplitter, VERSION, works } from './splitter'

/** The id of the download, and of its blocks between those of the dictionaries. */
export const formsId = (lang: string) => `${lang}-forms`

export async function offeredForms(lang: string, signal?: AbortSignal) {
  const { forms } = await getCatalog(signal)
  return forms?.find((f) => f.lang === lang)
}

/** Downloads the list of a language. False when it was cancelled. */
export function downloadForms(lang: string): Promise<boolean> {
  const id = formsId(lang)
  return download(id, async (signal, show) => {
    const offer = await offeredForms(lang, signal)
    if (!offer) {
      throw new Error(`The ${language(lang).name} word forms can't be downloaded right now.`)
    }
    await keep(id, db.forms, offer, await fetchOffer(offer, signal, show, 'word forms'))
  })
}

export async function removeForms(lang: string) {
  await letGo(formsId(lang), db.forms, lang)
  await db.meta.delete(formsId(lang))
}

/** Looks words up in a downloaded list. */
const listed = (words: string[], { lang, firstKeys }: StoredForms) =>
  basesOf(words, lang, firstKeys, async (n) => {
    const stored = await db.dictionaryBlocks.get([formsId(lang), n])
    if (!stored) throw new Error('The list of word forms is gone.')
    return unpackBlock<StoredForm>(stored.data)
  })

/**
 * The word that each form belongs to. Thousands of words take seconds on a phone, so what was
 * found is kept, and only new words are looked up.
 */
async function findBases(lang: string, words: string[], list: StoredForms | null) {
  const source = list?.file ?? VERSION
  const id = formsId(lang)
  const kept = (await db.meta.get(id))?.value as
    | { source: string; bases: [form: string, base: string][] }
    | undefined
  const bases = new Map(kept?.source === source ? kept.bases : [])
  const missing = words.filter((word) => !bases.has(word))
  if (missing.length === 0) return bases
  const found = await (list ? listed(missing, list) : dictionaryForms(missing))
  for (const [word, base] of found) bases.set(word, base)
  await db.meta.put({ key: id, value: { source, bases: [...bases] } })
  return bases
}

/** What there is to say about the number of words, with their forms counted once. */
export type FormCount =
  | { state: 'counting' | 'failed' | 'missing' | 'formless' | 'unsure' }
  | { state: 'counted'; count: number }

export function useFormCount(lang: string, terms: Term[]): FormCount {
  const grouping = groupingOf(lang)
  const list = useLiveQuery(async () => (await db.forms.get(lang)) ?? null, [lang])
  const splitter = useSplitter()
  const [result, setResult] = useState<FormCount>({ state: 'counting' })

  const words = knownWords(terms)
  const ready = grouping === 'splitter' ? works(splitter) : !!list
  // The terms are a new array on every render, so the words themselves say when to count again.
  const key = JSON.stringify(words)
  useEffect(() => {
    if (!ready) return
    let wanted = true
    const asked: string[] = JSON.parse(key)
    findBases(lang, asked, list ?? null).then(
      (found) => wanted && setResult({ state: 'counted', count: countBases(asked, found) }),
      () => wanted && setResult({ state: 'failed' }),
    )
    return () => {
      wanted = false
    }
  }, [ready, lang, list, key])

  if (grouping === 'formless' || grouping === 'unsure') return { state: grouping }
  if (ready) return result
  const looking = grouping === 'splitter' ? splitter === undefined : list === undefined
  return { state: looking ? 'counting' : 'missing' }
}
