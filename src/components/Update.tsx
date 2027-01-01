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
  const installing = stage === 'installing'
  return (
    <>
      <button
        type="button"
        className="primary"
        disabled={installing && !isNative}
        onClick={() => installUpdate().catch(toastError)}
      >
        {!isNative ? 'Restart and update' : installing ? 'Try again' : 'Install'}
      </button>
      <span className="hint">
        {!isNative
          ? 'Dogear closes, updates and opens again by itself.'
          : installing
            ? 'Dogear closes when the update goes in. Open it again after a few seconds. If your phone gets stuck, Dogear asks once more by itself. You can also press Try again.'
            : 'Your phone asks you to confirm, and then Dogear closes to update. The first time, it also asks you to allow installing from Dogear.'}
      </span>
    </>
  )
}

/** What the person gets, folded away. Includes the versions they skipped. */
export function WhatsNew() {
  const { offer } = useUpdates()
  if (!offer) return null
  return (
    <details className="whats-new">
      <summary>What's new</summary>
      {offer.news.map(({ version, changes }) => (
        <section key={version} aria-label={`Version ${version}`}>
          {offer.news.length > 1 && <h3>Version {version}</h3>}
          <ul>
            {changes.map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
        </section>
      ))}
      <a
        href={`https://github.com/Andrics/Dogear/releases/tag/v${offer.version}`}
        target="_blank"
        rel="noreferrer"
      >
        This version on GitHub
      </a>
    </details>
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
        <strong>Dogear {offer.version} is out.</strong> Your words and lessons stay.
      </p>
      <WhatsNew />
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
