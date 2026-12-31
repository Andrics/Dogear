import { cancelDownload, downloadDictionary, megabytes, useDownload } from '../dictionaries'
import { language } from '../lib/languages'
import { DownloadProgress } from './DownloadProgress'
import { toast, toastError } from './Toast'

/** A button that turns into a progress bar while the download comes in. */
export function DownloadButton(props: {
  id: string
  /** What it is, such as "the Spanish dictionary". */
  what: string
  label: string
  /** Read out instead of the label, when that alone doesn't say what it is about. */
  name?: string
  /** What to say once it's here. */
  ready?: string
  start: () => Promise<boolean>
}) {
  const { id, what, label, name, ready = `T${what.slice(1)} is ready`, start } = props
  const download = useDownload(id)

  if (!download) {
    return (
      <button
        type="button"
        aria-label={name ?? (label === 'Download' ? `Download ${what}` : undefined)}
        onClick={() =>
          start()
            .then((done) => done && toast(ready))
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
    <DownloadProgress
      label={`Downloading ${what}`}
      status={status}
      spinning={storing || total === 0}
      received={received}
      total={total}
      onCancel={storing ? undefined : () => cancelDownload(id)}
    />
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
