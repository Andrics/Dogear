import { useMemo, useRef, useState } from 'react'
import { StatusPicker } from '../components/StatusPicker'
import { toast, toastError } from '../components/Toast'
import { language } from '../lib/languages'
import { isLearning, type Term, withStatus } from '../lib/terms'
import { formatWordList, parseWordList } from '../lib/wordlist'
import { accept, saveFile } from '../platform'
import { importTerms, removeTerms, saveTerm, useSettings, useVocabulary } from '../store'

const FILTERS = {
  learning: { name: 'Learning', keep: (t: Term) => isLearning(t.status) },
  phrases: { name: 'Phrases', keep: (t: Term) => t.parts.length > 1 },
  known: { name: 'Known', keep: (t: Term) => t.status === 5 },
  ignored: { name: 'Ignored', keep: (t: Term) => t.status === 0 },
}

export function Words() {
  const { lang } = useSettings()
  const vocabulary = useVocabulary()
  const [filter, setFilter] = useState<keyof typeof FILTERS>('learning')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(100)
  const file = useRef<HTMLInputElement>(null)

  const all = useMemo(() => [...vocabulary.all.values()], [vocabulary])
  const query = search.trim().toLocaleLowerCase()
  const shown = useMemo(
    () =>
      all
        .filter((t) =>
          // A search looks everywhere, whichever list is open.
          query
            ? t.text.toLocaleLowerCase().includes(query) ||
              t.meaning.toLocaleLowerCase().includes(query)
            : FILTERS[filter].keep(t),
        )
        .sort((a, b) => b.createdAt - a.createdAt || a.text.localeCompare(b.text)),
    [all, filter, query],
  )

  const remove = async (term: Term) => {
    await removeTerms([term.id])
    toast(`“${term.text}” removed`, {
      label: 'Undo',
      run: () => saveTerm({ ...term, updatedAt: Date.now() }).catch(toastError),
    })
  }

  return (
    <main className="page">
      <header className="page-head">
        <h1>{language(lang).name} words</h1>
        <div className="panel-row">
          <button type="button" onClick={() => file.current?.click()}>
            Import list
          </button>
          <button
            type="button"
            disabled={all.length === 0}
            onClick={() =>
              saveFile(
                `dogear-${lang}-words.txt`,
                formatWordList(all.filter((t) => t.status !== 0)),
                'text/tab-separated-values',
              ).catch(toastError)
            }
          >
            Export list
          </button>
          <input
            ref={file}
            type="file"
            accept={accept('.csv,.tsv,.txt,text/csv,text/plain')}
            hidden
            aria-label="Word list file"
            onChange={(e) => {
              const input = e.currentTarget
              const chosen = input.files?.[0]
              chosen
                ?.text()
                .then((source) => importTerms(parseWordList(source, lang)))
                .then((added) =>
                  toast(
                    added === 0
                      ? 'No new words in that file'
                      : added === 1
                        ? '1 word added'
                        : `${added} words added`,
                  ),
                )
                .catch(toastError)
                .finally(() => {
                  input.value = ''
                })
            }}
          />
        </div>
      </header>

      <div className="filters">
        {Object.entries(FILTERS).map(([key, { name, keep }]) => (
          <button
            key={key}
            type="button"
            aria-pressed={!query && filter === key}
            onClick={() => {
              setFilter(key as keyof typeof FILTERS)
              setSearch('')
              setLimit(100)
            }}
          >
            {name} <small>{all.filter(keep).length.toLocaleString()}</small>
          </button>
        ))}
        <input
          type="search"
          placeholder="Search words and meanings"
          aria-label="Search words and meanings"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {shown.length === 0 ? (
        <div className="empty">
          <p>
            {query
              ? 'No saved word matches that.'
              : 'Nothing here yet. Words you save while reading show up in this list. You can also import a list from another app: a CSV file with a word and its meaning on each line.'}
          </p>
        </div>
      ) : (
        <ul className="word-list">
          {shown.slice(0, limit).map((term) => (
            <li key={term.id}>
              <div>
                <strong lang={lang}>{term.text}</strong>
                <input
                  key={term.meaning}
                  aria-label={`Meaning of ${term.text}`}
                  placeholder="Add a meaning"
                  defaultValue={term.meaning}
                  onBlur={(e) => {
                    const meaning = e.target.value.trim()
                    if (meaning !== term.meaning) {
                      saveTerm({ ...term, meaning, updatedAt: Date.now() }).catch(toastError)
                    }
                  }}
                />
                {term.context && (
                  <span className="hint" lang={lang}>
                    {term.context}
                  </span>
                )}
              </div>
              <StatusPicker
                value={term.status}
                onChange={(status) => saveTerm(withStatus(term, status)).catch(toastError)}
              />
              <button
                type="button"
                className="quiet"
                aria-label={`Remove ${term.text}`}
                onClick={() => remove(term).catch(toastError)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {shown.length > limit && (
        <button type="button" onClick={() => setLimit(limit + 200)}>
          Show more
        </button>
      )}
    </main>
  )
}
