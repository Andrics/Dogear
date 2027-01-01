// Turns the recordings of a story, one file for each page, into a single one that knows when
// each line is spoken.
import { spawn } from 'node:child_process'
import type { Cue } from '../src/lib/importers.ts'

const RATE = 44_100

function ffmpeg(args: string[], input?: Uint8Array): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const run = spawn('ffmpeg', ['-v', 'error', ...args], { stdio: ['pipe', 'pipe', 'inherit'] })
    const out: Buffer[] = []
    run.stdout.on('data', (data: Buffer) => out.push(data))
    run.on('error', reject)
    run.on('close', (code) =>
      code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg ended with ${code}`)),
    )
    run.stdin.end(input)
  })
}

const FORMAT = ['-f', 's16le', '-ar', `${RATE}`, '-ac', '1']

export async function decode(file: string): Promise<Int16Array> {
  const data = await ffmpeg(['-i', file, ...FORMAT, '-'])
  return new Int16Array(new Uint8Array(data).buffer)
}

const lettersOf = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

/** Saying even a single word takes a moment. */
const effortOf = (text: string) => lettersOf(text) + 8

/**
 * What is wrong with the recordings of a story, or null. Some are cut off, or hold the sound of
 * other pages, and then the time they take doesn't fit what they should say.
 */
export function faultOf(title: number, seconds: number[], pages: string[]): string | null {
  if (seconds.length !== pages.length) {
    return `${seconds.length} recordings for ${pages.length} pages`
  }
  if (title > 12) return `the title takes ${title.toFixed(0)} seconds`
  const paces = seconds.map((s, i) => s / effortOf(pages[i] as string))
  const usual = paces.toSorted((a, b) => a - b)[paces.length >> 1] as number
  const odd = paces.findIndex((pace) => pace < usual / 2 || pace > usual * 2)
  if (odd < 0) return null
  return `page ${odd + 1} takes ${((paces[odd] as number) / usual).toFixed(1)} times as long as it should`
}

/** How long a pause has to be to count, and in which steps they are looked for. */
const STEP = 0.02
const SHORTEST = 0.16

/** The pauses in a recording, in seconds. */
export function pausesOf(sound: Int16Array, rate = RATE): Cue[] {
  const step = Math.round(rate * STEP)
  const levels: number[] = []
  for (let at = 0; at + step <= sound.length; at += step) {
    let sum = 0
    for (let i = at; i < at + step; i++) sum += (sound[i] as number) ** 2
    levels.push(Math.sqrt(sum / step))
  }
  const loud = levels.toSorted((a, b) => a - b)[Math.floor(levels.length * 0.9)] ?? 0
  const pauses: Cue[] = []
  let from = -1
  for (const [i, level] of [...levels, Number.POSITIVE_INFINITY].entries()) {
    if (level < loud * 0.05) {
      if (from < 0) from = i
    } else if (from >= 0) {
      if ((i - from) * STEP >= SHORTEST) pauses.push({ start: from * STEP, end: i * STEP })
      from = -1
    }
  }
  return pauses
}

/**
 * When each line of a page is spoken. A line ends about where its share of the letters does, at
 * the clearest pause around there.
 */
export function timeLines(lines: string[], length: number, pauses: Cue[]): Cue[] {
  const efforts = lines.map(effortOf)
  const all = efforts.reduce((a, b) => a + b, 0)
  const cues: Cue[] = []
  let start = 0
  let said = 0
  for (const [i, effort] of efforts.entries()) {
    said += effort
    let end = (said / all) * length
    if (i === lines.length - 1) end = length
    else {
      const guess = end
      const near = Math.min(effort, efforts[i + 1] as number) * (length / all) * 0.6
      const worth = (p: Cue) => p.end - p.start - Math.abs((p.start + p.end) / 2 - guess) / 4
      const best = pauses
        .filter((p) => p.start > start && Math.abs((p.start + p.end) / 2 - guess) < near)
        .reduce<Cue | null>((a, b) => (a && worth(a) >= worth(b) ? a : b), null)
      if (best) end = (best.start + best.end) / 2
    }
    cues.push({ start, end })
    start = end
  }
  return cues
}

const round = (n: number) => Math.round(n * 100) / 100

/** One MP3 from several sounds. */
async function encode(
  sounds: Int16Array[],
  tags: Record<string, string>,
  rate = '64k',
): Promise<Buffer> {
  const sound = Buffer.concat(
    sounds.map((s) => new Uint8Array(s.buffer, s.byteOffset, s.byteLength)),
  )
  return ffmpeg(
    [
      ...[...FORMAT, '-i', '-', '-c:a', 'libmp3lame', '-b:a', rate, '-id3v2_version', '3'],
      ...Object.entries(tags).flatMap(([name, value]) => ['-metadata', `${name}=${value}`]),
      // Two runs give the same file, so nothing is published again without a reason.
      ...['-fflags', '+bitexact', '-f', 'mp3', '-'],
    ],
    sound,
  )
}

/** How long a sound is, in seconds. */
export const lengthOf = (sound: Int16Array) => sound.length / RATE

/** What is left of the silence before and after a sentence, in seconds. */
const EDGE = 0.15

/** A sentence without long silence around it, and as loud as the others. */
export function tidySound(sound: Int16Array, rate = RATE): Int16Array {
  const peak = sound.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
  if (peak === 0) return sound
  const isLoud = (value: number) => Math.abs(value) > peak * 0.03
  const edge = Math.round(rate * EDGE)
  const from = Math.max(0, sound.findIndex(isLoud) - edge)
  const to = Math.min(sound.length, sound.findLastIndex(isLoud) + 1 + edge)
  // Never quieter, and not so much louder that the noise behind a voice comes forward.
  const gain = Math.max(1, Math.min(4, (0.9 * 32_767) / peak))
  return sound.slice(from, to).map((value) => Math.round(value * gain))
}

/** Silence between two sentences, long enough to say one again, in seconds. */
const GAP = 1

/** Joins recordings of single sentences. Each one is as long as its recording, without the gap. */
export async function joinSentences(
  sounds: Int16Array[],
  tags: Record<string, string>,
): Promise<{ data: Uint8Array; cues: Cue[] }> {
  const silence = new Int16Array(RATE * GAP)
  let at = 0
  const cues = sounds.map((sound) => {
    const start = at
    at += lengthOf(sound) + GAP
    return { start: round(start), end: round(start + lengthOf(sound)) }
  })
  const all = sounds.flatMap((sound) => [sound, silence])
  return { data: await encode(all, tags, '48k'), cues }
}

/** Joins the recordings of a title and its pages, and makes them smaller. */
export async function joinRecordings(
  files: string[],
  pages: string[],
  tags: Record<string, string>,
): Promise<{ data: Uint8Array; cues: Cue[] } | { fault: string }> {
  const sounds: Int16Array[] = []
  for (const file of files) sounds.push(await decode(file))
  const seconds = sounds.map(lengthOf)
  const fault = faultOf(seconds[0] ?? 0, seconds.slice(1), pages)
  if (fault) return { fault }

  let at = seconds[0] as number
  const cues = pages.flatMap((page, i) => {
    const length = seconds[i + 1] as number
    const lines = page.split('\n')
    const pauses = lines.length > 1 ? pausesOf(sounds[i + 1] as Int16Array) : []
    const start = at
    at += length
    return timeLines(lines, length, pauses).map((c) => ({
      start: round(start + c.start),
      end: round(start + c.end),
    }))
  })
  return { data: await encode(sounds, tags), cues }
}
