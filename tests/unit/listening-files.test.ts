// @vitest-environment node
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { complete, isComplete, unpack } from '../../desktop/listening/files.js'
import parts from '../../src/listening/data/models.json'

type Item = Parameters<typeof isComplete>[1][number]
const root = mkdtempSync(join(tmpdir(), 'dogear-listening-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const item = (name: string, data: Buffer): Item => ({
  name,
  url: `https://example.com/${name}`,
  size: data.length,
  sha256: sha(data),
})
/** Answers as a server that can go on in the middle. */
const serve =
  (files: Record<string, Buffer>, asked: string[] = []) =>
  async (url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range')
    asked.push(`${url.split('/').pop()} ${range ?? 'all'}`)
    const data = files[url.split('/').pop() ?? ''] as Buffer
    const from = Number(range?.match(/\d+/)?.[0] ?? 0)
    return new Response(new Uint8Array(data.subarray(from)), { status: range ? 206 : 200 })
  }
const how = (fetch: ReturnType<typeof serve>, seen: number[] = []) => ({
  fetch,
  signal: new AbortController().signal,
  onProgress: (n: number) => seen.push(n),
})

function tgz(files: Record<string, string>) {
  const blocks = Object.entries(files).flatMap(([name, text]) => {
    const head = Buffer.alloc(512)
    head.write(`package/${name}`, 0)
    head.write(text.length.toString(8).padStart(11, '0'), 124)
    head.write('0', 156)
    const body = Buffer.alloc(Math.ceil(text.length / 512) * 512)
    body.write(text)
    return [head, body]
  })
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

describe('getting what listening needs', () => {
  const [a, b] = [Buffer.from('first file'), Buffer.from('the second')]
  const items = [item('a.bin', a), item('b.bin', b)]

  it('gets every file once', async () => {
    const folder = join(root, 'once')
    const asked: string[] = []
    const seen: number[] = []
    await complete(folder, items, how(serve({ 'a.bin': a, 'b.bin': b }, asked), seen))
    expect(await isComplete(folder, items)).toBe(true)
    expect(seen.at(-1)).toBe(a.length + b.length)
    await complete(folder, items, how(serve({}, asked)))
    expect(asked).toHaveLength(2)
    writeFileSync(join(folder, 'a.bin'), '')
    expect(await isComplete(folder, items)).toBe(false)
  })

  it('goes on where it stopped', async () => {
    const folder = join(root, 'again')
    const cut = async () => new Response(new Uint8Array(a.subarray(0, 4)))
    await expect(complete(folder, items, how(cut))).rejects.toThrow('unreachable')
    const asked: string[] = []
    await complete(folder, items, how(serve({ 'a.bin': a, 'b.bin': b }, asked)))
    expect(asked).toEqual(['a.bin bytes=4-', 'b.bin all'])
    expect(readFileSync(join(folder, 'a.bin'))).toEqual(a)
  })

  it('never keeps a file that is different', async () => {
    const folder = join(root, 'other')
    const wrong = Buffer.from('FIRST FILE')
    await expect(complete(folder, items, how(serve({ 'a.bin': wrong })))).rejects.toThrow('damaged')
    expect(existsSync(join(folder, 'a.bin'))).toBe(false)
    expect(existsSync(join(folder, 'a.bin.part'))).toBe(false)
  })

  it('takes the library out of its package', async () => {
    const packed = tgz({ 'engine.node': 'x'.repeat(700), 'readme.md': 'no' })
    expect([...unpack(packed).keys()]).toEqual(['engine.node', 'readme.md'])
    const folder = join(root, 'library')
    const list = [{ ...item('engine.tgz', packed), unpack: ['engine.node'] }]
    await complete(folder, list, how(serve({ 'engine.tgz': packed })))
    expect(readFileSync(join(folder, 'engine.node'), 'utf8')).toHaveLength(700)
    expect(existsSync(join(folder, 'readme.md'))).toBe(false)
    expect(await isComplete(folder, list)).toBe(true)
  })
})

it('only names files that can never change', () => {
  const all = [
    ...Object.values(parts.engines).flatMap((e): Item[] => e.files),
    ...Object.values(parts.models).flatMap((m): Item[] => m.files),
    parts.voice,
  ]
  for (const { url, sha256, size } of all) {
    expect(sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(size).toBeGreaterThan(0)
    expect(url).toMatch(
      /^https:\/\/(huggingface\.co\/.*\/resolve\/[0-9a-f]{40}|registry\.npmjs\.org|github\.com\/k2-fsa\/sherpa-onnx\/releases)\//,
    )
  }
})
