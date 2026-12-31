// Writes what goes along with each release: update.json, and what is new for the release's page.
// The apps read the update.json of the latest release to see whether they are behind, to say what
// they are missing, and to check what they downloaded.
//
//   node updates/describe.ts 1.2.3 release    names and describes the two apps in "release"
import { createHash } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Changes {
  version: string
  changes: string[]
}

/** The versions in CHANGELOG.md, newest first. Fails when it isn't a plain list for each. */
export function readChangelog(text: string): Changes[] {
  const [, ...parts] = text.split(/^## /m)
  return parts.map((part) => {
    const [version = '', ...lines] = part
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    const changes = lines.map((line) => line.replace(/^- /, ''))
    const sound =
      /^\d+\.\d+\.\d+$/.test(version) &&
      changes.length > 0 &&
      lines.every((line) => line.startsWith('- '))
    if (!sound) throw new Error(`CHANGELOG.md has to be a list of changes under each version`)
    return { version, changes }
  })
}

/** What the builds call the apps. */
export const BUILT = { windows: 'Dogear-Setup.exe', android: 'Dogear.apk' }

/** What a release calls them, so that people can tell which version they downloaded. */
export const fileNames = (version: string) => ({
  windows: `Dogear-${version}-Windows-Setup.exe`,
  android: `Dogear-${version}-Android.apk`,
})

const describe = (path: string, file: string) => {
  const content = readFileSync(path)
  return {
    file,
    size: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  }
}

/**
 * Describes the apps that were built into a folder. Apps that are already out read this, so only
 * ever add to it. They download each file by the name it has here.
 */
export function describeRelease(version: string, folder: string, changelog: Changes[]) {
  if (changelog[0]?.version !== version) {
    throw new Error(`CHANGELOG.md has to start with what is new in ${version}`)
  }
  const names = fileNames(version)
  return {
    version,
    // Someone may have skipped a few versions, but nobody reads fifty.
    changelog: changelog.slice(0, 10),
    windows: describe(join(folder, BUILT.windows), names.windows),
    android: describe(join(folder, BUILT.android), names.android),
  }
}

if (import.meta.main) {
  const [version, folder] = process.argv.slice(2)
  if (!version || !folder) throw new Error('Usage: node updates/describe.ts <version> <folder>')
  const changelog = readChangelog(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'))
  const text = JSON.stringify(describeRelease(version, folder, changelog), null, 2)
  writeFileSync(join(folder, 'update.json'), `${text}\n`)
  const list = changelog[0]?.changes.map((change) => `- ${change}\n`).join('')
  writeFileSync(join(folder, 'whats-new.md'), `## What's new\n\n${list}\n`)
  const names = fileNames(version)
  renameSync(join(folder, BUILT.windows), join(folder, names.windows))
  renameSync(join(folder, BUILT.android), join(folder, names.android))
  console.log(text)
}
