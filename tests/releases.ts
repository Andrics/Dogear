// Stands in for Dogear's releases on GitHub, with a made-up later version, for the tests that
// update an installed app.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { BUILT, describeRelease, fileNames } from '../updates/describe.ts'

export const LATER = '99.0.0'

/** Serves the apps in a folder, under the names they get in a release. While `damaged` is on, their last byte is wrong. */
export async function serveReleases(folder: string, port = 0) {
  const update = JSON.stringify(
    describeRelease(LATER, folder, [{ version: LATER, changes: ['A made-up change'] }]),
  )
  const names = fileNames(LATER)
  const files = new Map([
    [`/files/${names.windows}`, BUILT.windows],
    [`/files/${names.android}`, BUILT.android],
  ])
  const state = { damaged: false }
  const server = createServer((request, response) => {
    const url = request.url ?? ''
    const file = files.get(url)
    // GitHub sends both the latest release and each file on to another address.
    if (url === '/latest/download/update.json') {
      response.writeHead(302, { location: `/download/v${LATER}/update.json` }).end()
    } else if (url.startsWith(`/download/v${LATER}/`)) {
      response.writeHead(302, { location: `/files/${url.split('/').pop()}` }).end()
    } else if (url === '/files/update.json') {
      response.end(update)
    } else if (file) {
      const content = readFileSync(join(folder, file))
      if (state.damaged) content[content.length - 1] = (content.at(-1) as number) ^ 1
      response.writeHead(200, { 'content-length': content.length }).end(content)
    } else response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return {
    state,
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
