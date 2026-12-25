import { cancelDownload, downloadDictionary, megabytes, useDownload } from '../dictionaries'
import { language } from '../lib/languages'
import { DownloadProgress } from './DownloadProgress'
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
    <DownloadProgress
      label={`Downloading the ${name} dictionary`}
      status={status}
      spinning={storing || total === 0}
      received={received}
      total={total}
      onCancel={storing ? undefined : () => cancelDownload(lang)}
    />
  )
}
