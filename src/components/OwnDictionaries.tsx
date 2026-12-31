import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { db } from '../db'
import { cancelDownload, inOrder, megabytes, type OnDevice, useDownload } from '../dictionaries'
import { LANGUAGES, language } from '../lib/languages'
import { IMPORT, importDictionaries, moveUp, removeOwnDictionary } from '../owndictionaries'
import { chooseFiles } from '../platform'
import { useSettings } from '../store'
import { DownloadProgress } from './DownloadProgress'
import { toast, toastError } from './Toast'

const TYPES = '.zip,.xz,.txz,.bz2,.tbz2,.gz,.tgz,.tar,.ifo,.idx,.dict,.dz,.syn,.tsv,.tab,.txt'

/** Adds dictionaries from the person's own files, and lists them. */
export function OwnDictionaries() {
  const settings = useSettings()
  const [lang, setLang] = useState(settings.lang)
  const order = settings.dictionaryOrder
  const groups = useLiveQuery(async () => {
    const langs = new Set((await db.ownDictionaries.toArray()).map((d) => d.lang))
    return Promise.all(LANGUAGES.filter((l) => langs.has(l.code)).map((l) => inOrder(l.code)))
  }, [order])
  const progress = useDownload(IMPORT)

  const add = async () => {
    const files = await chooseFiles(TYPES)
    if (files.length === 0) return
    const added = await importDictionaries(files, lang)
    // The file can say itself which language it is for.
    for (const { name, lang } of added) toast(`Added "${name}" for ${language(lang).name}`)
  }

  const row = ({ id, name, stored }: OnDevice, at: number, group: OnDevice[]) => {
    const title = name || `Downloaded ${language(stored.lang).name} dictionary`
    return (
      <li key={id} className="setting">
        <span className="own-name">
          {title}
          <small>
            {language(stored.lang).name}, {stored.words.toLocaleString()}{' '}
            {stored.words === 1 ? 'word' : 'words'}, {megabytes(stored.size)}
          </small>
        </span>
        <div className="dictionary-actions">
          {at > 0 && (
            <button
              type="button"
              className="quiet"
              aria-label={`Show ${title} before ${group[at - 1]?.name || 'the downloaded one'}`}
              onClick={() => moveUp(id, stored.lang).catch(toastError)}
            >
              Move up
            </button>
          )}
          {name && (
            <button
              type="button"
              className="quiet"
              aria-label={`Remove ${title}`}
              onClick={() =>
                removeOwnDictionary(id)
                  .then(() => toast(`Removed. That freed ${megabytes(stored.size)}.`))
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

  return (
    <>
      <h3>Your own dictionaries</h3>
      <p>
        Add dictionaries you have as files: Yomitan, StarDict, or a list with a word, a tab and its
        meaning on each line. They stay on this device and aren't synced.
      </p>
      {groups?.map((group) => (
        <ul key={group[0]?.stored.lang} className="dictionaries">
          {group.map(row)}
        </ul>
      ))}
      <div className="setting">
        <label>
          For{' '}
          <select
            aria-label="Language of the dictionary"
            value={lang}
            onChange={(e) => setLang(e.target.value)}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        {progress ? (
          <DownloadProgress
            label="Adding your dictionary"
            status={
              progress.received === 0
                ? 'Opening it'
                : `Reading it, ${Math.floor((progress.received / progress.total) * 100)}%`
            }
            spinning
            received={progress.received}
            total={progress.total}
            onCancel={() => cancelDownload(IMPORT)}
          />
        ) : (
          <button type="button" onClick={() => add().catch(toastError)}>
            Add from files
          </button>
        )}
      </div>
    </>
  )
}
