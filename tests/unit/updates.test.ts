// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DamagedError,
  download,
  findUpdate,
  isIntact,
  isNewer,
  type Offer,
  RELEASES,
  readOffer,
  tidy,
} from '../../desktop/update-file.js'
import { version } from '../../package.json'
import { BUILT, describeRelease, fileNames, readChangelog } from '../../updates/describe'
import { badge } from '../../updates/downloads'
import { setLinks } from '../../updates/links'

const news = [{ version: '1.10.0', changes: ['Something new'] }]
let released: string
let folder: string
let offer: Offer

beforeEach(() => {
  released = mkdtempSync(join(tmpdir(), 'dogear-released-'))
  folder = join(released, 'downloaded')
  writeFileSync(join(released, BUILT.windows), 'the installer')
  writeFileSync(join(released, BUILT.android), 'the app')
  offer = readOffer(describeRelease('1.10.0', released, news))
})
afterEach(() => rmSync(released, { recursive: true, force: true }))

const answering = (body: string, status = 200) =>
  vi.fn(async (_url: string, _init?: RequestInit) => new Response(body, { status }))
const get = (fetch: ReturnType<typeof answering>, signal = new AbortController().signal) => {
  const onProgress = vi.fn()
  return { onProgress, done: download(offer, folder, { fetch, signal, onProgress }) }
}

describe('finding an update', () => {
  it('compares versions by number', () => {
    expect(isNewer('0.10.0', '0.9.9')).toBe(true)
    expect(isNewer('1.0.0', '0.99.99')).toBe(true)
    expect(isNewer('0.6.0', '0.6.0')).toBe(false)
    expect(isNewer('0.5.9', '0.6.0')).toBe(false)
  })

  it('reads what a release says about itself', async () => {
    const fetch = answering(JSON.stringify(describeRelease('1.10.0', released, news)))
    expect(await findUpdate('1.9.0', fetch)).toEqual({
      version: '1.10.0',
      changelog: news,
      file: 'Dogear-1.10.0-Windows-Setup.exe',
      size: 13,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect(fetch.mock.calls[0]?.[0]).toBe(`${RELEASES}latest/download/update.json`)
    expect(await findUpdate('1.10.0', fetch)).toBeNull()
    expect(await findUpdate('2.0.0', fetch)).toBeNull()
  })

  it('refuses anything odd', async () => {
    const good = describeRelease('1.10.0', released, news)
    const odd = [
      {},
      { ...good, version: '1.10.0/../..' },
      { ...good, windows: { ...good.windows, file: '../other.exe' } },
      { ...good, windows: { ...good.windows, size: -1 } },
      { ...good, windows: { ...good.windows, sha256: '' } },
    ]
    for (const described of odd) expect(() => readOffer(described)).toThrow()
    await expect(findUpdate('1.0.0', answering('Not found', 404))).rejects.toThrow('404')
  })
})

describe('downloading an update', () => {
  it('keeps the file of that very release, and does not download it twice', async () => {
    const fetch = answering('the installer')
    const { done, onProgress } = get(fetch)
    const path = await done
    expect(fetch.mock.calls[0]?.[0]).toBe(
      `${RELEASES}download/v1.10.0/Dogear-1.10.0-Windows-Setup.exe`,
    )
    expect(readFileSync(path, 'utf8')).toBe('the installer')
    expect(onProgress).toHaveBeenLastCalledWith(13)
    expect(await isIntact(path, offer)).toBe(true)

    await get(fetch).done
    expect(fetch).toHaveBeenCalledTimes(1)
    writeFileSync(path, 'something else')
    expect(await isIntact(path, offer)).toBe(false)
    await get(fetch).done
    expect(readFileSync(path, 'utf8')).toBe('the installer')
  })

  it('keeps nothing that is changed, cut short or too long', async () => {
    for (const body of ['The installer', 'the inst', 'the installer and more']) {
      await expect(get(answering(body)).done).rejects.toThrow(DamagedError)
      expect(readdirSync(folder)).toEqual([])
    }
  })

  it('stops when cancelled', async () => {
    const controller = new AbortController()
    const { done } = get(answering('the installer'), controller.signal)
    controller.abort()
    await expect(done).rejects.toThrow()
    expect(readdirSync(folder)).toEqual([])
  })

  it('clears away what was already installed', async () => {
    await get(answering('the installer')).done
    await tidy(folder, '1.9.0')
    expect(readdirSync(folder)).toEqual(['Dogear-Setup-1.10.0.exe'])
    writeFileSync(join(folder, 'Dogear-Setup-1.11.0.exe.part'), 'half')
    await tidy(folder, '1.10.0')
    expect(readdirSync(folder)).toEqual([])
    await tidy(join(folder, 'missing'), '1.10.0')
  })
})

describe('what is new', () => {
  const changelog = readFileSync('CHANGELOG.md', 'utf8')

  it('is written for this version', () => {
    expect(readChangelog(changelog).map((entry) => entry.version)).toContain(version)
  })

  it('refuses a release without it', () => {
    expect(() => describeRelease('1.11.0', released, news)).toThrow('what is new in 1.11.0')
    expect(() => readChangelog('# Title\n\n## 1.0.0\n\n## 0.9.0\n\n- Something')).toThrow()
    expect(() => readChangelog('# Title\n\n## 1.0.0\n\nSomething')).toThrow()
  })
})

describe('the files of a release', () => {
  it('have names that every version since 0.6.0 accepts', () => {
    // These are the rules in the apps that are already out, so they can't be changed here.
    const { windows, android } = describeRelease('1.10.0', released, news)
    expect(windows.file).toMatch(/^\w[\w.-]*\.exe$/)
    expect(android.file).toMatch(/^\w[\w.-]*\.apk$/)
  })

  it('are what the readme and the guide link to', () => {
    const { windows, android } = fileNames('1.10.0')
    for (const page of ['README.md', 'docs/guide.md']) {
      const links = setLinks(readFileSync(page, 'utf8'), '1.9.0')
      const text = setLinks(links, '1.10.0')
      expect(text).toContain(`(${RELEASES}download/v1.10.0/${windows})`)
      expect(text).toContain(`(${RELEASES}download/v1.10.0/${android})`)
      expect(text).not.toMatch(/latest\/download|1\.9\.0/)
    }
    expect(() => setLinks('No links', '1.10.0')).toThrow('missing')
  })

  it('are counted together over all versions', () => {
    const old = { assets: [{ name: 'Dogear-Setup.exe', download_count: 1200 }] }
    const newer = {
      assets: [
        { name: fileNames('1.10.0').windows, download_count: 34 },
        { name: fileNames('1.10.0').android, download_count: 5 },
        { name: 'update.json', download_count: 900 },
      ],
    }
    expect(badge([old, newer], 'Windows downloads', '.exe').message).toBe('1,234')
    expect(badge([old, newer], 'Android downloads', '.apk').message).toBe('5')
  })
})
