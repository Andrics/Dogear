import { toast, toastError } from '../components/Toast'
import { UpdateSteps, WhatsNew } from '../components/Update'
import { updateSettings, useSettings } from '../store'
import { checkForUpdates, useUpdates } from '../updates'

export function UpdateSettings() {
  const { findUpdates } = useSettings()
  const { current, checking, offer } = useUpdates()
  if (!current) return null
  return (
    <section className="settings" aria-label="Updates">
      <h2>Updates</h2>
      {offer ? (
        <>
          <p>
            You have Dogear {current}, and {offer.version} is out. Your words and lessons stay.{' '}
            <WhatsNew version={offer.version} />
          </p>
          <div className="panel-row">
            <UpdateSteps />
          </div>
        </>
      ) : (
        <>
          <p>You have Dogear {current}.</p>
          <div className="panel-row">
            <button
              type="button"
              disabled={checking}
              onClick={() =>
                checkForUpdates()
                  .then((newer) => newer || toast('You have the latest version'))
                  .catch(toastError)
              }
            >
              {checking && <span className="spinner" aria-hidden="true" />}
              Check for updates
            </button>
          </div>
        </>
      )}
      <label className="setting">
        <span>
          Look for new versions when Dogear starts
          <small>This asks GitHub. Nothing is downloaded until you choose to.</small>
        </span>
        <input
          type="checkbox"
          checked={findUpdates}
          onChange={(e) => updateSettings({ findUpdates: e.target.checked })}
        />
      </label>
    </section>
  )
}
