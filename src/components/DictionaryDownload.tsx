import { cancelDownload, downloadDictionary, megabytes, useDownload } from '../dictionaries'
import { language } from '../lib/languages'
import { toast, toastError } from './Toast'

/** A button that turns into a progress bar while the dictionary comes in. */
export function DictionaryDownload(props: { lang: string; label: string; primary?: boolean }) {
  const { lang, label } = props
  const download = useDownload(lang)
  const { name } = language(lang)

  if (!download) {
    return (
      <button
        type="button"
        className={props.primary ? 'primary' : undefined}
        aria-label={label === 'Download' ? `Download the ${name} dictionary` : undefined}
        onClick={() =>
          downloadDictionary(lang)
            .then((done) => done && toast(`The ${name} dictionary is ready`))
            .catch(toastError)
        }
      >
        {label}
      </button>
    )
  }

  const { received, total, storing } = download
  const status = storing
    ? 'Saving it on this device'
    : total === 0
      ? 'Starting'
      : `${megabytes(received)} of ${megabytes(total)}`
  return (
    <div className="download">
      <div className="download-status">
        <span className="hint">
          {(storing || total === 0) && <span className="spinner" aria-hidden="true" />}
          {status}
        </span>
        {!storing && (
          <button type="button" className="link" onClick={() => cancelDownload(lang)}>
            Cancel
          </button>
        )}
      </div>
      <progress
        aria-label={`Downloading the ${name} dictionary`}
        max={total || 1}
        value={received}
      />
    </div>
  )
}
