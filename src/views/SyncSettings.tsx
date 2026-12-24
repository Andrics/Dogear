import { useEffect, useState } from 'react'
import { toast, toastError } from '../components/Toast'
import { APP_KEY, connect, connectUrl, disconnect, syncNow, useSyncStatus } from '../sync'

export function SyncSettings() {
  const { connected, busy, syncedAt, error } = useSyncStatus()
  if (!APP_KEY) return null
  return (
    <section className="settings">
      <h2>Sync between devices</h2>
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}
      {connected ? (
        <>
          <p>
            Your words, lessons and progress are kept in step through your Dropbox, whenever this
            device is online. Audio stays on the device you added it to.
          </p>
          <p className="hint" role="status">
            {busy
              ? 'Syncing'
              : syncedAt
                ? `Last synced ${new Date(syncedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
                : 'Not synced yet'}
          </p>
          <div className="panel-row">
            <button type="button" disabled={busy} onClick={() => syncNow().catch(toastError)}>
              Sync now
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() =>
                disconnect()
                  .then(() => toast('Disconnected. Everything is still on this device.'))
                  .catch(toastError)
              }
            >
              Disconnect
            </button>
          </div>
        </>
      ) : (
        <Connect />
      )}
    </section>
  )
}

function Connect() {
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)

  // Ready before the click, because browsers only open a new tab straight from one.
  useEffect(() => {
    connectUrl().then(setUrl, toastError)
  }, [])

  return (
    <>
      <p>
        Connect the same free Dropbox account on each device, and your words, lessons and progress
        follow you. Your other device doesn't have to be on. Dogear can only see its own folder in
        your Dropbox.
      </p>
      <ol className="steps">
        <li>
          <a className="button" href={url || undefined} target="_blank" rel="noreferrer">
            Get a code from Dropbox
          </a>
        </li>
        <li>
          <form
            className="answer"
            onSubmit={(e) => {
              e.preventDefault()
              setBusy(true)
              connect(code)
                .catch(toastError)
                .finally(() => setBusy(false))
            }}
          >
            <input
              aria-label="Code from Dropbox"
              placeholder="Paste the code here"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button type="submit" className="primary" disabled={busy || !code.trim()}>
              {busy ? 'Connecting' : 'Connect'}
            </button>
          </form>
        </li>
      </ol>
    </>
  )
}
