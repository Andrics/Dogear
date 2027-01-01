// @vitest-environment node
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { rangeOf, serveFile } from '../../desktop/youtube/files.js'
import { fileNameFor, problemIn, readInfo } from '../../desktop/youtube/info.js'
import { mux } from '../../desktop/youtube/mux.js'
import { checkedId, checkedName, runTool } from '../../desktop/youtube/run.js'
import { DamagedError, getTool, hashIn, hasTool, isSigned } from '../../desktop/youtube/tool.js'

const folder = mkdtempSync(join(tmpdir(), 'dogear-youtube-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const signal = () => new AbortController().signal

// The real list of a release, with its signature.
const sums = readFileSync('tests/fixtures/youtube/SHA2-256SUMS')
const signature = readFileSync('tests/fixtures/youtube/SHA2-256SUMS.sig')

describe('the signature of yt-dlp', () => {
  it('accepts what its makers signed, and nothing else', () => {
    expect(isSigned(sums, signature)).toBe(true)
    expect(isSigned(Buffer.concat([sums, Buffer.from(' ')]), signature)).toBe(false)
    for (const at of [0, 3, 10, 30, 200, signature.length - 1]) {
      const changed = Buffer.from(signature)
      changed[at] = (changed[at] ?? 0) ^ 1
      expect(isSigned(sums, changed), `byte ${at}`).toBe(false)
    }
    expect(isSigned(sums, signature.subarray(0, 100))).toBe(false)
    expect(isSigned(sums, Buffer.alloc(0))).toBe(false)
  })

  it('refuses a signature by someone else', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 4096 })
    const signed = signature.subarray(3, 3 + 6 + signature.readUInt16BE(7))
    const end = Buffer.from([4, 0xff, 0, 0, 0, signed.length])
    const theirs = sign('sha512', Buffer.concat([sums, signed, end]), privateKey)
    const forged = Buffer.concat([signature.subarray(0, signature.length - 512), theirs])
    // The number is written without the zeros at its start, so its length may differ a little.
    forged.writeUInt16BE(theirs.length * 8, forged.length - 514)
    expect(isSigned(sums, forged, publicKey)).toBe(true)
    expect(isSigned(sums, forged)).toBe(false)
  })

  it('finds the hash of a file', () => {
    expect(hashIn(sums.toString(), 'yt-dlp.exe')).toMatch(/^[0-9a-f]{64}$/)
    expect(hashIn(sums.toString(), 'yt-dlp.exe ')).toBeNull()
  })

  it('never keeps a program that is not the released one', async () => {
    const place = join(folder, 'tool')
    const fetch = async (url: string) =>
      url.endsWith('.sig')
        ? new Response(new Uint8Array(signature))
        : url.endsWith('SUMS')
          ? new Response(new Uint8Array(sums))
          : new Response('something else')
    await expect(
      getTool({ folder: place, fetch, signal: signal(), onProgress: () => {} }),
    ).rejects.toThrow(DamagedError)
    expect(await hasTool(place)).toBe(false)
  })
})

describe('running yt-dlp', () => {
  const program = join(folder, 'fake')
  const fake = (script: string) => {
    writeFileSync(program, `#!${process.execPath}\n${script}`)
    chmodSync(program, 0o755)
  }
  const run = (args: string[], onLine?: (line: string) => void, stop = signal()) =>
    runTool(args, {
      tools: folder,
      cwd: folder,
      signal: stop,
      program,
      runtime: '/dogear',
      ...(onLine && { onLine }),
    })

  it('takes no options from this computer, and lends it Dogear to run scripts with', async () => {
    fake('console.log(JSON.stringify([process.argv.slice(2), process.env.ELECTRON_RUN_AS_NODE]))')
    const [args, asNode] = JSON.parse(await run(['-J']))
    expect(args).toEqual(expect.arrayContaining(['--ignore-config', '--no-plugin-dirs']))
    expect(args).toContain('node:/dogear')
    expect(args.at(-1)).toBe('-J')
    expect(asNode).toBe('1')
  })

  it('passes lines on as they come', async () => {
    fake("process.stdout.write('one\\ntw'); setTimeout(() => process.stdout.write('o\\n'), 50)")
    const lines: string[] = []
    await run([], (line) => lines.push(line))
    expect(lines).toEqual(['one', 'two'])
  })

  it('says why it failed', async () => {
    fake("console.error('ERROR: [youtube] x: HTTP Error 429: Too Many Requests'); process.exit(1)")
    await expect(run([])).rejects.toMatchObject({
      problem: 'blocked',
      detail: expect.stringContaining('429'),
    })
  })

  it('stops when it is cancelled', async () => {
    fake('setTimeout(() => {}, 60000)')
    const stop = new AbortController()
    const running = run([], undefined, stop.signal)
    setTimeout(() => stop.abort(), 200)
    await expect(running).rejects.toMatchObject({ problem: 'cancelled' })
  })

  it('takes only what can be a video or a format', () => {
    expect(checkedId('eRsGyueVLvQ')).toBe('eRsGyueVLvQ')
    expect(checkedId('-abcdefghi_')).toBe('-abcdefghi_')
    for (const id of ['', '--exec=calc', 'eRsGyueVLvQ/..', 5, undefined]) {
      expect(() => checkedId(id)).toThrow()
    }
    expect(checkedName('140-drc')).toBe('140-drc')
    for (const name of ['--exec', '../x', 'a,b', 'a[b]', '', null]) {
      expect(() => checkedName(name)).toThrow()
    }
  })
})

describe('what went wrong', () => {
  it.each([
    ['Sign in to confirm you’re not a bot. Use --cookies-from-browser', 'blocked'],
    ['HTTP Error 429: Too Many Requests', 'blocked'],
    [
      "Video unavailable. This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour.",
      'blocked',
    ],
    ['Sign in to confirm your age. This video may be inappropriate for some users.', 'age'],
    ['Private video. Sign in if you have been granted access', 'private'],
    ['Video unavailable. This video has been removed by the uploader', 'gone'],
    ['Join this channel to get access to members-only content', 'members'],
    ['The uploader has not made this video available in your country', 'country'],
    ['This video is DRM protected', 'drm'],
    ['This live event will begin in 3 hours.', 'live'],
    ['unable to download video data: HTTP Error 403: Forbidden', 'refused'],
    ['unable to write data: [Errno 28] No space left on device', 'space'],
    ['Unable to download webpage: Failed to resolve www.youtube.com', 'unreachable'],
    ['Something new', 'failed'],
  ])('%s', (text, problem) => {
    const log = `WARNING: HTTP Error 429, but it went on\nERROR: [youtube] eRsGyueVLvQ: ${text}`
    expect(problemIn(log)).toBe(problem)
  })
})

describe('what yt-dlp says about a video', () => {
  const caption = [{ ext: 'json3' }, { ext: 'vtt' }]
  const info = {
    id: 'eRsGyueVLvQ',
    title: 'Sintel',
    channel: 'Blender',
    duration: 888,
    language: 'en',
    live_status: 'not_live',
    formats: [
      { format_id: 'sb0', ext: 'mhtml', protocol: 'mhtml', vcodec: 'none', acodec: 'none' },
      { format_id: '91', ext: 'mp4', protocol: 'm3u8_native', vcodec: 'avc1', acodec: 'mp4a' },
      {
        format_id: '137',
        ext: 'mp4',
        protocol: 'https',
        vcodec: 'avc1.640028',
        acodec: 'none',
        height: 1080,
        width: 1920,
        fps: 24,
        tbr: 2500.4,
        filesize: 1000,
        dynamic_range: 'SDR',
      },
      { format_id: '140', ext: 'm4a', protocol: 'https', vcodec: 'none', acodec: 'mp4a', abr: 129 },
      {
        format_id: '140-drc',
        ext: 'm4a',
        protocol: 'https',
        vcodec: 'none',
        acodec: 'mp4a',
        abr: 129,
      },
      {
        format_id: '1',
        ext: 'mp4',
        protocol: 'https',
        vcodec: 'avc1',
        acodec: 'none',
        has_drm: true,
      },
    ],
    subtitles: { en: caption, live_chat: [{ ext: 'json' }] },
    automatic_captions: { es: caption, 'en-orig': caption, en: caption },
  }

  it('keeps what can be downloaded', () => {
    const { formats, captions, live } = readInfo(info)
    expect(formats.map((f) => f.id)).toEqual(['137', '140', '140-drc'])
    expect(formats[0]).toMatchObject({ video: true, audio: false, height: 1080, rate: 2500 })
    expect(formats[2]?.rank).toBeLessThan(formats[1]?.rank ?? 0)
    expect(live).toBe(false)
    // Not the ones that were translated by a machine.
    expect(captions).toEqual([
      { id: 'en', lang: 'en', auto: false },
      { id: 'en-orig', lang: 'en', auto: true },
    ])
  })

  it('names a quality the way YouTube does, whatever the shape of the video', () => {
    const heightOf = (change: object) =>
      readInfo({ formats: [{ ...info.formats[2], ...change }] }).formats[0]?.height
    expect(heightOf({ width: 1080, height: 1920 })).toBe(1080)
    expect(heightOf({ width: 1920, height: 818 })).toBe(1080)
    expect(heightOf({ width: 2048, height: 872, format_note: '1440p' })).toBe(1440)
    expect(heightOf({ width: 1920, height: 1080, format_note: '1080p60, THROTTLED' })).toBe(1080)
  })

  it("finds the language of a person's own track", () => {
    const subtitles = { 'de-jwyiGF9oSqQ': caption, 'no-ur-dpJjj1U0': caption, 'zh-Hans': caption }
    expect(readInfo({ subtitles }).captions.map((t) => [t.id, t.lang])).toEqual([
      ['de-jwyiGF9oSqQ', 'de'],
      ['no-ur-dpJjj1U0', 'no'],
      ['zh-Hans', 'zh-Hans'],
    ])
  })

  it('makes names that Windows takes', () => {
    expect(fileNameFor('¿Qué? "AC/DC": <1>', 'eRsGyueVLvQ')).toBe('¿Qué AC DC 1 [eRsGyueVLvQ]')
    expect(fileNameFor('..\\..\\x', 'eRsGyueVLvQ')).not.toMatch(/[\\/]/)
    expect(fileNameFor('', 'eRsGyueVLvQ')).toBe('[eRsGyueVLvQ]')
    expect([...fileNameFor('猫'.repeat(300), 'eRsGyueVLvQ')].length).toBeLessThan(100)
  })
})

describe('showing a file to the page', () => {
  writeFileSync(join(folder, 'a [x].mp4'), '0123456789')
  const ask = (name: string, range?: string, method = 'GET') =>
    serveFile(
      folder,
      name,
      new Request('app://dogear/x', { method, headers: range ? { range } : {} }),
    )

  it('gives all of it or a part', async () => {
    const whole = await ask('a [x].mp4')
    expect([whole.status, await whole.text()]).toEqual([200, '0123456789'])
    const part = await ask('a [x].mp4', 'bytes=2-4')
    expect([part.status, await part.text()]).toEqual([206, '234'])
    expect(part.headers.get('content-range')).toBe('bytes 2-4/10')
    expect(await (await ask('a [x].mp4', 'bytes=7-')).text()).toBe('789')
    expect((await ask('a [x].mp4', 'bytes=10-')).status).toBe(416)
    const head = await ask('a [x].mp4', undefined, 'HEAD')
    expect([head.status, head.headers.get('content-length'), await head.text()]).toEqual([
      200,
      '10',
      '',
    ])
    expect(rangeOf('bytes=-3', 10)).toEqual({ start: 7, end: 9 })
  })

  it('gives nothing from anywhere else', async () => {
    for (const name of ['b.mp4', '../a [x].mp4', '..\\a.mp4', '/etc/passwd', 'fake', '..', '']) {
      expect((await ask(name)).status, name).toBe(404)
    }
  })
})

it('puts a picture and its sound into one file without changing them', async () => {
  // The last sound starts a moment before zero, as that of some songs does.
  for (const [type, sound] of [
    ['mp4', 'sound'],
    ['webm', 'sound'],
    ['mp4', 'sound-early'],
  ] as const) {
    const parts = ['film', sound].map((part) => `tests/fixtures/youtube/${part}.${type}`)
    const target = join(folder, `${sound}-whole.${type}`)
    await mux(parts, target)
    const { ALL_FORMATS, EncodedPacketSink, FilePathSource, Input } = await import('mediabunny')
    const open = (path: string) =>
      new Input({ source: new FilePathSource(path), formats: ALL_FORMATS })
    const packets = async (path: string, kind: 'video' | 'audio') => {
      const input = open(path)
      const track = await (kind === 'video'
        ? input.getPrimaryVideoTrack()
        : input.getPrimaryAudioTrack())
      if (!track) throw new Error('No track')
      const list: string[] = []
      for await (const packet of new EncodedPacketSink(track).packets()) {
        const hash = createHash('sha256').update(packet.data).digest('hex')
        list.push(`${packet.timestamp.toFixed(2)} ${hash}`)
      }
      return list
    }
    expect(await packets(target, 'video')).toEqual(await packets(parts[0] ?? '', 'video'))
    expect(await packets(target, 'audio')).toEqual(await packets(parts[1] ?? '', 'audio'))
  }
})
