import { useRef, useState } from 'react'
import { toast, toastError } from '../components/Toast'
import { canUseDeepL, removeDeepLKey, saveDeepLKey, useDeepL } from '../deepl'

export function DeepLSettings() {
  const saved = useDeepL()
  const [busy, setBusy] = useState(false)
  // Read straight from the field, so the key is never part of what the app remembers.
  const field = useRef<HTMLInputElement>(null)

  const save = async () => {
    const input = field.current
    const key = input?.value.trim()
    if (!input || !key) return
    setBusy(true)
    try {
      const tried = await saveDeepLKey(key)
      input.value = ''
      toast(tried ? 'DeepL is ready' : "Key saved. DeepL couldn't be reached to try it out.")
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="settings">
      <h2>DeepL</h2>
      {!canUseDeepL ? (
        <p>
          The Windows and Android apps can translate with your own DeepL key. A browser can't,
          because DeepL doesn't answer web pages and a page has no safe place for a key.
        </p>
      ) : saved ? (
        <>
          <p>
            Translations come from DeepL. Your key is encrypted on this device, and is only ever
            sent to DeepL. It isn't in backups or sync, so add it on each device.
          </p>
          <div className="panel-row">
            <button type="button" onClick={() => removeDeepLKey().catch(toastError)}>
              Remove the key
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Better translations, with a{' '}
            <a href="https://www.deepl.com/pro-api" target="_blank" rel="noreferrer">
              DeepL API key
            </a>{' '}
            of your own. It's encrypted on this device, only ever sent to DeepL, and left out of
            backups and sync.
          </p>
          <div className="field-button">
            <input
              ref={field}
              type="password"
              aria-label="DeepL API key"
              placeholder="Paste your key"
              autoComplete="off"
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void save()
              }}
            />
            <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
              {busy ? 'Trying it' : 'Save'}
            </button>
          </div>
        </>
      )}
    </section>
  )
}
