import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'io.github.andrics.dogear',
  appName: 'Dogear',
  webDir: 'dist',
  // It would write everything the app hands to Android, the DeepL key included, to the phone's log.
  loggingBehavior: 'none',
}

export default config
