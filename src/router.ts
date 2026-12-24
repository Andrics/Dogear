import { useSyncExternalStore } from 'react'

// The address lives after the # so the app works from any folder, any host and inside
// the Android app without a server that knows its pages.

const read = () => window.location.hash.replace(/^#\/?/, '') || 'library'

export function useRoute(): string[] {
  const path = useSyncExternalStore((changed) => {
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, read)
  return path.split('/').map(decodeURIComponent)
}

export function go(path: string) {
  window.location.hash = `#/${path}`
}
