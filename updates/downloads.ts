// Counts how often each app was downloaded, over all versions, for the badges in the readme.
// The file names differ per version, which shields.io can't add up by itself.
//
//   node updates/downloads.ts releases.json folder    writes windows.json and android.json
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface Release {
  assets: { name: string; download_count: number }[]
}

/** A badge as https://shields.io/badges/endpoint-badge wants it. */
export function badge(releases: Release[], label: string, ending: string) {
  const count = releases
    .flatMap((release) => release.assets)
    .filter((asset) => asset.name.endsWith(ending))
    .reduce((sum, asset) => sum + asset.download_count, 0)
  return { schemaVersion: 1, label, message: count.toLocaleString('en'), color: '7a4fb5' }
}

if (import.meta.main) {
  const [source, folder] = process.argv.slice(2)
  if (!source || !folder) throw new Error('Usage: node updates/downloads.ts <releases> <folder>')
  // gh gives a list for each page of releases.
  const releases = (JSON.parse(readFileSync(source, 'utf8')) as Release[][]).flat()
  if (!releases.length) throw new Error('No releases')
  const write = (name: string, label: string, ending: string) =>
    writeFileSync(join(folder, name), `${JSON.stringify(badge(releases, label, ending))}\n`)
  write('windows.json', 'Windows downloads', '.exe')
  write('android.json', 'Android downloads', '.apk')
}
