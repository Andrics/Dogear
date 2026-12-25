import '@fontsource-variable/atkinson-hyperlegible-next/wght.css'
import '@fontsource-variable/literata/wght.css'
import './styles.css'
import { registerSW } from 'virtual:pwa-register'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { closeOnBack } from './back'
import { startDeepL } from './deepl'
import { isDesktop, isNative, listenForBack } from './platform'
import { forgetSplitLessons } from './splitter'
import { start } from './store'
import { startSync } from './sync'
import { startUpdates } from './updates'
import { forgetVideos } from './videos'

const root = createRoot(document.getElementById('root') as HTMLElement)

start().then(
  () => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
    void startSync()
    void startDeepL()
    void startUpdates()
    void forgetVideos()
    void forgetSplitLessons()
  },
  () =>
    root.render(
      <main className="page">
        <h1>Dogear can't open its storage</h1>
        <p>
          Your lessons and words are kept on this device, and the browser isn't allowing that.
          Private windows often block it. Try a normal window.
        </p>
      </main>,
    ),
)

listenForBack(closeOnBack)
// The Android and desktop apps already have their files on the device.
if (!isNative && !isDesktop) registerSW({ immediate: true })
// Asks the browser not to clear the words when the disk gets full.
void navigator.storage?.persist?.()
