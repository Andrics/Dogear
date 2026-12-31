// Points the download links in the readme and the guide at a version. The files have the version
// in their names, so GitHub's "latest" address can't reach them. The Release workflow runs this
// once a version is out.
//
//   node updates/links.ts 1.2.3 README.md docs/guide.md
import { readFileSync, writeFileSync } from 'node:fs'
import { fileNames } from './describe.ts'

const RELEASES = 'https://github.com/Andrics/Dogear/releases/'

/** Fails when a page has no link for one of the apps, since it would then stay behind unnoticed. */
export function setLinks(text: string, version: string): string {
  const names = fileNames(version)
  const found = { exe: 0, apk: 0 }
  const changed = text.replace(
    /https:\/\/github\.com\/Andrics\/Dogear\/releases\/(?:latest\/download|download\/v[\d.]+)\/Dogear[\w.-]*\.(exe|apk)/g,
    (_link, kind: 'exe' | 'apk') => {
      found[kind]++
      return `${RELEASES}download/v${version}/${kind === 'exe' ? names.windows : names.android}`
    },
  )
  if (!found.exe || !found.apk) throw new Error('A download link is missing')
  return changed
}

if (import.meta.main) {
  const [version, ...pages] = process.argv.slice(2)
  if (!version || !pages.length) throw new Error('Usage: node updates/links.ts <version> <page>...')
  for (const page of pages) writeFileSync(page, setLinks(readFileSync(page, 'utf8'), version))
}
