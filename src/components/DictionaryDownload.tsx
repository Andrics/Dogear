import { cancelDownload, downloadDictionary, megabytes, useDownload } from '../dictionaries'
import { language } from '../lib/languages'
import { toast, toastError } from './Toast'

/** A button that turns into a progress bar while the download comes in. */
export function DownloadButton(props: {
  id: string
  /** What it is, such as "the Spanish dictionary". */
  what: string
  label: string
  start: () => Promise<boolean>
}) {
  const { id, what, label, start } = props
  const download = useDownload(id)

  if (!download) {
    return (
      <button
        type="button"
        aria-label={label === 'Download' ? `Download ${what}` : undefined}
        onClick={() =>
          start()
            .then((done) => done && toast(`T${what.slice(1)} is ready`))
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
          <button type="button" className="link" onClick={() => cancelDownload(id)}>
            Cancel
          </button>
        )}
      </div>
      <progress aria-label={`Downloading ${what}`} max={total || 1} value={received} />
    </div>
  )
}

export function DictionaryDownload({ lang, label }: { lang: string; label: string }) {
  return (
    <DownloadButton
      id={lang}
      what={`the ${language(lang).name} dictionary`}
      label={label}
      start={() => downloadDictionary(lang)}
    />
  )
}
