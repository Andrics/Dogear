import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { DictionaryDownload } from '../components/DictionaryDownload'
import { OwnDictionaries } from '../components/OwnDictionaries'
import { toast, toastError } from '../components/Toast'
import { db } from '../db'
import { getCatalog, megabytes, removeDictionary } from '../dictionaries'
import type { CatalogEntry } from '../lib/dictfile'
import { LANGUAGES, language } from '../lib/languages'
import { updateSettings, useSettings } from '../store'

export function DictionarySettings() {
  const { lang, hiddenWarnings } = useSettings()
  const stored = useLiveQuery(() => db.dictionaries.toArray())
  const [offers, setOffers] = useState<Map<string, CatalogEntry>>()

  // Only for the sizes and newer editions. Without a connection the rest still works.
  useEffect(() => {
    const controller = new AbortController()
    getCatalog(controller.signal).then(
      ({ dictionaries }) => setOffers(new Map(dictionaries.map((d) => [d.lang, d]))),
      () => {},
    )
    return () => controller.abort()
  }, [])

  if (!stored) return null
  const kept = new Map(stored.map((d) => [d.lang, d]))
  const used = stored.reduce((n, d) => n + d.size, 0)

  const row = (code: string) => {
    const { name } = language(code)
    const own = kept.get(code)
    const offer = offers?.get(code)
    return (
      <li key={code} className="setting">
        <span>
          {name}
          <small>
            {own
              ? `On this device, ${megabytes(own.size)}`
              : offer
                ? `${megabytes(offer.size)}, ${offer.words.toLocaleString()} words`
                : 'Not downloaded'}
          </small>
        </span>
        <div className="dictionary-actions">
          {(!own || (offer && offer.file !== own.file)) && (
            <DictionaryDownload lang={code} label={own ? `Update ${name}` : 'Download'} />
          )}
          {own && (
            <button
              type="button"
              className="quiet"
              aria-label={`Remove the ${name} dictionary`}
              onClick={() =>
                removeDictionary(code)
                  .then(() => toast(`Removed. That freed ${megabytes(own.size)}.`))
                  .catch(toastError)
              }
            >
              Remove
            </button>
          )}
        </div>
      </li>
    )
  }

  const first = LANGUAGES.filter((l) => l.code === lang || kept.has(l.code))
  const others = LANGUAGES.filter((l) => !first.includes(l))
  return (
    <section className="settings" aria-label="Dictionaries">
      <h2>Dictionaries</h2>
      <p>
        Download a dictionary to look words up without internet. It stays on this device until you
        remove it. Definitions are in English.
      </p>
      <ul className="dictionaries">{first.map((l) => row(l.code))}</ul>
      <details>
        <summary>Other languages</summary>
        <ul className="dictionaries">{others.map((l) => row(l.code))}</ul>
      </details>
      {stored.length > 1 && <p className="hint">All together they take up {megabytes(used)}.</p>}
      <OwnDictionaries />
      {hiddenWarnings.length > 0 && (
        <div className="setting">
          <span>
            Warnings about missing things
            <small>You chose not to see some of them again.</small>
          </span>
          <button
            type="button"
            onClick={() => updateSettings({ hiddenWarnings: [] }).catch(toastError)}
          >
            Show them again
          </button>
        </div>
      )}
    </section>
  )
}
