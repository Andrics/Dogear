// Writes update.json, which goes along with each release. The apps read the one of the latest
// release to see whether they are behind, and to check what they downloaded.
//
//   node updates/describe.ts 1.2.3 release    describes the two apps in the folder "release"
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const describe = (folder: string, file: string) => {
  const content = readFileSync(join(folder, file))
  return {
    file,
    size: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  }
}

/** Apps that are already out read this, so only ever add to it. */
export const describeRelease = (version: string, folder: string) => ({
  version,
  windows: describe(folder, 'Dogear-Setup.exe'),
  android: describe(folder, 'Dogear.apk'),
})

if (import.meta.main) {
  const [version, folder] = process.argv.slice(2)
  if (!version || !folder) throw new Error('Usage: node updates/describe.ts <version> <folder>')
  const text = JSON.stringify(describeRelease(version, folder), null, 2)
  writeFileSync(join(folder, 'update.json'), `${text}\n`)
  console.log(text)
}
