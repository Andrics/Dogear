// bench.ts <folder> <model> <threads> <sentences> <languages…>
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { availableParallelism, cpus } from 'node:os'
import { startEngine } from '../desktop/listening/engine.js'
import { loadHanzi, foldHanzi } from '../src/lib/hanzi.ts'
import { listen, RATE } from '../src/listening/listen.ts'
import { linesFrom, timeLines } from '../src/listening/timing.ts'

const [folder = '', model = '', threads = '4', count = '30', ...langs] = process.argv.slice(2)
const root = resolve(folder)
await loadHanzi()
console.log(`## ${cpus()[0]?.model} x${availableParallelism()}, ${threads} threads`)

function* files(dir: string): Generator<string> {
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) yield* files(p); else yield p }
}
/** 16-bit or float wave files. */
function wave(path: string): Int16Array {
  const b = readFileSync(path); let at = 12; let float = false
  while (at < b.length) {
    const id = b.toString('latin1', at, at + 4); const size = b.readUInt32LE(at + 4); at += 8
    if (id === 'fmt ') { float = b.readUInt16LE(at) === 3; if (b.readUInt32LE(at + 4) !== RATE) throw Error('rate') }
    if (id === 'data') { const d = b.subarray(at, at + size); return float ? Int16Array.from({ length: d.length / 4 }, (_, i) => d.readFloatLE(i * 4) * 32767) : Int16Array.from({ length: d.length / 2 }, (_, i) => d.readInt16LE(i * 2)) }
    at += size + (size & 1)
  }
  throw Error('no data')
}
/** First and last moment that isn't silent. */
function edges(s: Int16Array): [number, number] {
  let top = 0; for (const x of s) top = Math.max(top, Math.abs(x))
  const f = 160; let a = -1, z = 0
  for (let i = 0; i + f <= s.length; i += f) { let m = 0; for (let n = i; n < i + f; n++) m = Math.max(m, Math.abs(s[n]!)); if (m > top * 0.06) { if (a < 0) a = i; z = i + f } }
  return [Math.max(0, a), z]
}
const norm = (t: string, cjk: boolean) => { const p = foldHanzi(t).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s]/gu, cjk ? '' : ' '); return cjk ? [...p.replace(/\s/g, '')] : p.trim().split(/\s+/) }
function edits(a: string[], b: string[]) { let l = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const r = [i]; for (let j = 1; j <= b.length; j++) r[j] = Math.min(l[j]! + 1, r[j - 1]! + 1, l[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)); l = r } return l[b.length]! }

for (const l of langs) {
  const lang = l === 'cmn_hans_cn' ? 'zh' : l.slice(0, 2)
  const paths = new Map([...files(join(root, 'speech', l))].map((p) => [p.split(/[\\/]/).at(-1), p]))
  const seen = new Set<string>(); const parts: Int16Array[] = []; const truth: { text: string; start: number; end: number }[] = []
  let at = 0
  for (const row of readFileSync(join(root, 'speech', l, 'dev.tsv'), 'utf8').split('\n')) {
    const [id = '', file = '', raw = ''] = row.split('\t'); const p = paths.get(file)
    if (!p || seen.has(id) || seen.size >= Number(count)) continue
    seen.add(id); const s = wave(p); const [a, z] = edges(s); const cut = s.slice(a, z)
    truth.push({ text: raw, start: at / RATE, end: (at + cut.length) / RATE })
    // Pauses between sentences like those of someone who reads a story.
    const pause = new Int16Array(RATE * (0.35 + 0.15 * (seen.size % 4))); parts.push(cut, pause); at += cut.length + pause.length
  }
  const all = new Int16Array(at); { let o = 0; for (const p of parts) { all.set(p, o); o += p.length } }
  const loading = performance.now()
  const engine = startEngine({ library: join(root, 'engine', 'sherpa-onnx.node'), vad: join(root, 'vad.onnx'), model: join(root, 'model'), kind: model.split('-')[0]!, lang, threads: Number(threads) })
  const began = performance.now()
  const pieces = await listen((async function* () { for (let i = 0; i < all.length; i += RATE * 2) yield all.slice(i, i + RATE * 2) })(), engine, { lang })
  const took = (performance.now() - began) / 1000
  const cjk = ['ja', 'zh'].includes(lang) || lang === 'ko'
  const want = norm(truth.map((t) => t.text).join(' '), cjk); const got = norm(linesFrom(pieces, lang).map((l) => l.text).join(' '), cjk)
  const wrong = edits(want, got) / want.length
  const { cues, heard } = timeLines(truth.map((t) => t.text), pieces)
  const off = cues.flatMap((c, i) => (c ? [Math.abs(c.start - truth[i]!.start)] : [])).sort((a, b) => a - b)
  const offEnd = cues.flatMap((c, i) => (c ? [Math.abs(c.end - truth[i]!.end)] : [])).sort((a, b) => a - b)
  // Where speech starts in each clip by itself, since loudness alone takes noise for speech.
  for (const [i, t] of truth.entries()) {
    const alone = startEngine({ library: join(root, 'engine', 'sherpa-onnx.node'), vad: join(root, 'vad.onnx'), model: join(root, 'model'), kind: model.split('-')[0]!, lang, threads: Number(threads) })
    const clip = all.slice(Math.round(t.start * RATE), Math.round(t.end * RATE))
    const speech = [...(await alone.voice(clip)), ...(await alone.voice(null))]
    const c = cues[i]
    console.log('LINE', lang, i, 'loud', t.start.toFixed(2), t.end.toFixed(2), 'speech', (t.start + (speech[0]?.[0] ?? 0) / RATE).toFixed(2), (t.start + (speech.at(-1)?.[1] ?? 0) / RATE).toFixed(2), 'found', c?.start.toFixed(2), c?.end.toFixed(2), t.text.slice(0, 20))
  }
  const q = (x: number[], p: number) => (x[Math.floor(x.length * p)] ?? Number.NaN).toFixed(2)
  console.log(`RESULT ${model} ${lang} audio=${(at / RATE).toFixed(0)}s load=${((began - loading) / 1000).toFixed(1)}s rtf=${(took / (at / RATE)).toFixed(3)} ${cjk ? 'cer' : 'wer'}=${(wrong * 100).toFixed(1)}% timed=${off.length}/${truth.length} heard=${(heard * 100).toFixed(0)}% start p50=${q(off, 0.5)} p90=${q(off, 0.9)} max=${off.at(-1)?.toFixed(2)} end p50=${q(offEnd, 0.5)} p90=${q(offEnd, 0.9)} rss=${(process.resourceUsage().maxRSS / 1e6).toFixed(2)}GB`)
  for (const x of linesFrom(pieces, lang).slice(0, 5)) console.log(`   ${x.start.toFixed(2)}-${x.end.toFixed(2)} ${x.text}`)
  for (const [i, t] of truth.slice(0, 3).entries()) console.log(`   = ${t.start.toFixed(2)}-${t.end.toFixed(2)} [${cues[i]?.start.toFixed(2)}] ${t.text}`)
}
