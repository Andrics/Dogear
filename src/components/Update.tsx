import { megabytes } from '../dictionaries'
import { isNative } from '../platform'
import { updateSettings, useSettings } from '../store'
import { cancelUpdate, downloadUpdate, installUpdate, useUpdates } from '../updates'
import { DownloadProgress } from './DownloadProgress'
import { toastError } from './Toast'

/** Takes the person from a newer version to having it: download, then install. */
export function UpdateSteps() {
  const { offer, stage, received } = useUpdates()
  if (!offer) return null
  if (stage === 'downloading') {
    return (
      <DownloadProgress
        label={`Downloading Dogear ${offer.version}`}
        status={received ? `${megabytes(received)} of ${megabytes(offer.size)}` : 'Starting'}
        spinning={!received}
        received={received}
        total={offer.size}
        onCancel={cancelUpdate}
      />
    )
  }
  if (stage === 'offered') {
    return (
      <button type="button" className="primary" onClick={() => downloadUpdate().catch(toastError)}>
        Download ({megabytes(offer.size)})
      </button>
    )
  }
  return (
    <>
      <button
        type="button"
        className="primary"
        disabled={stage === 'installing'}
        onClick={() => installUpdate().catch(toastError)}
      >
        {isNative ? 'Install' : 'Restart and update'}
      </button>
      <span className="hint">
        {isNative
          ? 'Your phone asks you to confirm. The first time, it also asks you to allow installing from Dogear.'
          : 'Dogear closes, updates and opens again by itself.'}
      </span>
    </>
  )
}

export function WhatsNew({ version }: { version: string }) {
  return (
    <a
      href={`https://github.com/Andrics/Dogear/releases/tag/v${version}`}
      target="_blank"
      rel="noreferrer"
    >
      See what's new
    </a>
  )
}

/** Tells about a newer version, until it is closed. Settings keeps offering it. */
export function UpdateNotice() {
  const { offer, stage } = useUpdates()
  const { skippedVersion } = useSettings()
  if (!offer || offer.version === skippedVersion) return null
  return (
    <aside className="update-notice" aria-label="Update">
      <p>
        <strong>Dogear {offer.version} is out.</strong> Your words and lessons stay.{' '}
        <WhatsNew version={offer.version} />
      </p>
      <div className="panel-row">
        <UpdateSteps />
        {(stage === 'offered' || stage === 'ready') && (
          <button
            type="button"
            className="quiet"
            onClick={() => updateSettings({ skippedVersion: offer.version }).catch(toastError)}
          >
            Not now
          </button>
        )}
      </div>
    </aside>
  )
}
