import { useLiveQuery } from 'dexie-react-hooks'
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react'
import { useStoredAccents } from '../accents'
import { db } from '../db'
import { getCatalog, megabytes, useDownload } from '../dictionaries'
import type { Catalog } from '../lib/dictfile'
import { language } from '../lib/languages'
import { useSplitter, works } from '../splitter'
import { createStore, updateSettings, useSettings } from '../store'
import { useMainlandInstead, useVoice } from '../voices'
import { AccentsMissing } from './AccentsDownload'
import { DictionaryDownload } from './DictionaryDownload'
import { SplitterDownload } from './SplitterDownload'
import { toastError } from './Toast'

/** Warnings that were closed with "Not now". They come back when the app starts again. */
const closed = createStore<readonly string[]>([])

/**
 * Tells what doesn't work, or not fully, for the language being learned. Each warning can be
 * put away for good, for this language only, and a new kind of problem still shows. Give it
 * the language as its key.
 */
export function MissingNotice() {
  const { lang, translateTo, hiddenWarnings } = useSettings()
  const later = useSyncExternalStore(closed.subscribe, closed.get)
  const dictionary = useLiveQuery(async () => !!(await db.dictionaries.get(lang)), [lang])
  const own = useLiveQuery(() => db.ownDictionaries.where('lang').equals(lang).count(), [lang])
  const splitter = useSplitter()
  const accents = useStoredAccents()
  const voice = useVoice(lang)
  const mainlandInstead = useMainlandInstead()
  if (dictionary === undefined || own === undefined) return null
  if (splitter === undefined || accents === undefined) return null

  const { name } = language(lang)
  const target = language(translateTo).name
  const warnings: [kind: string, applies: boolean, text: ReactNode][] = [
    ['dictionary', !dictionary && own === 0, <NoDictionary key="dictionary" lang={lang} />],
    [
      'words',
      lang === 'ja' && !works(splitter),
      <div key="words">
        <strong>Japanese words are cut into pieces.</strong>
        <SplitterDownload />
      </div>,
    ],
    ['accents', lang === 'ja' && !accents, <AccentsMissing key="accents" />],
    [
      'voice',
      voice === false,
      <p key="voice">
        <strong>No {name} voice.</strong> This device can't read {name} aloud. You may be able to
        add a voice in its speech settings. Recordings and videos still play.
      </p>,
    ],
    [
      'taiwanese-voice',
      mainlandInstead,
      <p key="taiwanese-voice">
        <strong>No Taiwanese voice.</strong> A mainland Chinese voice is used instead, so what you
        hear can differ from the zhuyin. You may be able to add a Chinese (Taiwan) voice in this
        device's speech settings.
      </p>,
    ],
    [
      'english',
      // There is no telling what language someone's own dictionary explains things in.
      translateTo !== 'en' && own === 0,
      <p key="english">
        <strong>Meanings are in English.</strong> The dictionaries have no {target}. To get {target}
        , press Translate under a word.
      </p>,
    ],
  ]
  const id = (kind: string) => `${lang}:${kind}`
  const shown = warnings.filter(
    ([kind, applies]) => applies && !hiddenWarnings.includes(id(kind)) && !later.includes(id(kind)),
  )
  if (shown.length === 0) return null
  const ids = shown.map(([kind]) => id(kind))
  return (
    <aside className="missing-notice" aria-label={`What is missing for ${name}`}>
      <h2>Some things are missing for {name}</h2>
      <ul>
        {shown.map(([kind, , text]) => (
          <li key={kind}>{text}</li>
        ))}
      </ul>
      <div className="panel-row">
        <button type="button" onClick={() => closed.set([...closed.get(), ...ids])}>
          Not now
        </button>
        <button
          type="button"
          className="quiet"
          onClick={() =>
            updateSettings({ hiddenWarnings: [...hiddenWarnings, ...ids] }).catch(toastError)
          }
        >
          Don't show again for {name}
        </button>
      </div>
    </aside>
  )
}

function NoDictionary({ lang }: { lang: string }) {
  const { name } = language(lang)
  const catalog = useCatalog()
  const loading = useDownload(lang)
  const offer = catalog?.dictionaries.find((d) => d.lang === lang)
  // Without a connection there is no telling, and the download says so itself.
  const exists = !catalog || !!offer || !!loading
  return (
    <>
      <p>
        <strong>No {name} dictionary on this device.</strong>{' '}
        {exists
          ? 'Until you download it, words can only be looked up online.'
          : "There is none to download yet, so words can only be looked up online, and some won't be found. If you have one as a file, you can add it in Settings."}
      </p>
      {exists && (
        <DictionaryDownload
          lang={lang}
          label={offer ? `Download dictionary (${megabytes(offer.size)})` : 'Download dictionary'}
        />
      )}
    </>
  )
}

/** Asked for once while the app is open, and only when something is missing. */
let asked: Promise<Catalog> | undefined

function useCatalog(): Catalog | undefined {
  const [catalog, setCatalog] = useState<Catalog>()
  useEffect(() => {
    asked ??= getCatalog()
    asked.then(setCatalog, () => {
      asked = undefined
    })
  }, [])
  return catalog
}
