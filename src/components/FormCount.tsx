import { useCallback } from 'react'
import { megabytes } from '../dictionaries'
import { downloadForms, formsId, offeredForms, useFormCount } from '../forms'
import { language } from '../lib/languages'
import type { Term } from '../lib/terms'
import { DownloadButton } from './DictionaryDownload'
import { SplitterDownload, useOfferedSize } from './SplitterDownload'

/** Why some languages have no such count. */
const UNSURE: Record<string, string> = {
  ar: 'Arabic writes small words such as “and” and “the” onto the next word, and Dogear can’t take them apart reliably.',
  he: 'Hebrew writes small words such as “and” and “the” onto the next word, and Dogear can’t take them apart reliably.',
  ko: 'Korean writes particles onto the word before them, and Dogear can’t take them apart reliably.',
  la: 'There is no list of Latin word forms yet that Dogear may share.',
}

/** The number of known words when all forms of one count once, or why there is none. */
export function FormCount({ lang, terms }: { lang: string; terms: Term[] }) {
  const result = useFormCount(lang, terms)
  const { name } = language(lang)
  switch (result.state) {
    case 'counted':
      return (
        <p className="form-count">
          <strong>{result.count.toLocaleString()}</strong>
          with forms put together
          <small>An estimate: “go” and “went” are one here</small>
        </p>
      )
    case 'counting':
      return (
        <p className="form-count" role="status">
          <strong>…</strong>
          with forms put together
          <small>Counting</small>
        </p>
      )
    case 'missing':
      return <Missing lang={lang} />
    case 'failed':
      return (
        <p className="form-count hint">
          The forms of a word couldn't be put together on this device right now.
        </p>
      )
    case 'formless':
      return (
        <p className="form-count hint">
          {name} words don't change their form, so there is nothing to put together.
        </p>
      )
    case 'unsure':
      return (
        <p className="form-count hint">
          No second count with forms put together: it would be wrong. {UNSURE[lang]}
        </p>
      )
  }
}

function Missing({ lang }: { lang: string }) {
  if (lang === 'ja') {
    return (
      <div className="form-count">
        <p>Counting forms like 食べる and 食べました as one word needs the word splitter.</p>
        <SplitterDownload />
      </div>
    )
  }
  return <ListMissing lang={lang} />
}

function ListMissing({ lang }: { lang: string }) {
  const { name } = language(lang)
  const offered = useCallback((signal: AbortSignal) => offeredForms(lang, signal), [lang])
  const size = useOfferedSize(true, offered)
  return (
    <div className="form-count">
      <p>Count all forms of a word as one, too? It needs a list of {name} word forms, once.</p>
      <FormsButton lang={lang} label={`Download list${size ? ` (${megabytes(size)})` : ''}`} />
    </div>
  )
}

export function FormsButton({ lang, label }: { lang: string; label: string }) {
  return (
    <DownloadButton
      id={formsId(lang)}
      what={`the ${language(lang).name} word forms`}
      label={label}
      ready={`The ${language(lang).name} word forms are ready`}
      start={() => downloadForms(lang)}
    />
  )
}
