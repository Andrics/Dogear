import { language } from '../lib/languages'
import { useShown } from '../look'
import { saveCut, useSettings, useVocabulary } from '../store'
import { toast, toastError } from './Toast'

/** The words that were joined or split in the current language. Only shown when there are any. */
export function Corrections() {
  const { lang } = useSettings()
  const { cuts } = useVocabulary()
  const shown = useShown(lang)
  const active = cuts.filter((c) => c.lang === lang && c.parts).toReversed()
  if (active.length === 0) return null
  return (
    <section className="settings" aria-label="Corrected words">
      <h2>Corrected {language(lang).name} words</h2>
      <p>How you joined or split words in your lessons, latest first.</p>
      <ul className="corrections">
        {active.map(({ id, at: _, ...cut }) => (
          <li key={id}>
            <span lang={lang}>
              {shown(cut.parts?.join(' | ') ?? '')}
              {cut.sentence && <small>Only in: {shown(cut.sentence)}</small>}
            </span>
            <button
              type="button"
              className="quiet"
              aria-label={`Take back ${cut.parts?.join(' | ')}`}
              onClick={() => {
                saveCut({ ...cut, parts: null }).catch(toastError)
                toast('Taken back', {
                  label: 'Undo',
                  run: () => void saveCut(cut).catch(toastError),
                })
              }}
            >
              Take back
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
