// Which of YouTube's many files to offer, and which subtitles go with them.

import type { Cue, Imported } from '../lib/importers'
import { cleanText } from '../lib/text'

/** One of the files that YouTube has of a video. Good ones have only pictures or only sound. */
export interface Format {
  id: string
  video: boolean
  audio: boolean
  /** Pictures and sound can only be put together when they are of the same type. */
  type: 'mp4' | 'webm'
  codec: string
  height: number
  fps: number
  hdr: boolean
  /** Thousands of bits a second. */
  rate: number
  /** In bytes. 0 when it isn't known. */
  size: number
  /** Higher for the original sound than for a dubbed one. */
  rank: number
}

export interface Track {
  id: string
  lang: string
  /** Made by a computer that listened to the video. */
  auto: boolean
}

export interface FoundVideo {
  id: string
  title: string
  author: string
  /** In seconds. */
  duration: number
  /** What is spoken in it, when YouTube knows. */
  lang: string
  license: string
  live: boolean
  formats: Format[]
  captions: Track[]
}

/** The id in a link to a YouTube video, or null for anything else. */
export function videoIdIn(link: string): string | null {
  const text = link.trim()
  if (/^[\w-]{11}$/.test(text)) return text
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '')
  const parts = url.pathname.split('/').filter(Boolean)
  let id: string | null | undefined
  if (host === 'youtu.be') id = parts[0]
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = ['shorts', 'live', 'embed', 'v'].includes(parts[0] ?? '')
      ? parts[1]
      : url.searchParams.get('v')
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null
}

export interface Choice {
  /** What to download for it, the pictures first. */
  formats: Format[]
  size: number
}
export interface VideoChoice extends Choice {
  height: number
  fps: number
  /** The sound that can go with it, the best first. Empty when it's in the same file. */
  sounds: Format[]
}

/** The one that plays on the most devices comes first. */
const CODECS = [/^avc1/, /^vp0?9/, /^av01/]
const codecRank = ({ codec }: Format) => {
  const at = CODECS.findIndex((pattern) => pattern.test(codec))
  return at < 0 ? CODECS.length : at
}

/** The original sound at each quality, the best first. */
function soundsOf(formats: Format[], type?: Format['type']): Format[] {
  const sounds = formats.filter((f) => f.audio && !f.video && (!type || f.type === type))
  const best = Math.max(...sounds.map((f) => f.rank))
  const out: Format[] = []
  for (const sound of sounds.filter((f) => f.rank === best).sort((a, b) => b.rate - a.rate)) {
    // Nobody can hear the difference between two that are this close.
    const last = out.at(-1)
    if (!last || sound.rate < last.rate * 0.85) out.push(sound)
  }
  return out
}

const sum = (formats: Format[]) => formats.reduce((n, f) => n + f.size, 0)

/**
 * What to offer without the video. YouTube has most sound as m4a and as webm. The m4a is the one
 * that goes with most videos, and more music players open it. YouTube has also refused the webm
 * of a video whose m4a it handed over. So webm is only for when there's no m4a nearly as good.
 */
export function soundChoices(formats: Format[]): Choice[] {
  const all = soundsOf(formats)
  const m4a = soundsOf(formats, 'mp4')
  const [best, own] = [all[0], m4a[0]]
  const good = best && own && own.rank === best.rank && own.rate >= best.rate * 0.7
  return (good ? m4a : all).map((f) => ({ formats: [f], size: f.size }))
}

/** One choice for each height, the best first. `limit` is the most bytes the device can play. */
export function videoChoices(formats: Format[], limit = Number.POSITIVE_INFINITY): VideoChoice[] {
  const sounds = { mp4: soundsOf(formats, 'mp4'), webm: soundsOf(formats, 'webm') }
  const usable = formats.filter((f) => f.video && (f.audio || sounds[f.type].length > 0))
  const byHeight = new Map<number, Format[]>()
  for (const f of usable) byHeight.set(f.height, [...(byHeight.get(f.height) ?? []), f])
  return [...byHeight]
    .sort(([a], [b]) => b - a)
    .flatMap(([height, list]) => {
      const [best] = list.sort(
        (a, b) =>
          // Colours made for special screens look washed out on others.
          Number(a.hdr) - Number(b.hdr) ||
          b.fps - a.fps ||
          Number(a.audio) - Number(b.audio) ||
          codecRank(a) - codecRank(b) ||
          b.rate - a.rate,
      )
      if (!best) return []
      const own = best.audio ? [] : sounds[best.type]
      const chosen = own[0] ? [best, own[0]] : [best]
      const size = sum(chosen)
      if (size > limit) return []
      return [{ height, fps: best.fps, formats: chosen, size, sounds: own }]
    })
}

/** The same video with another sound. */
export function withSound(choice: VideoChoice, sound: Format | undefined): Choice {
  const [video] = choice.formats
  if (!video || !sound || !choice.sounds.includes(sound)) return choice
  const formats = [video, sound]
  return { formats, size: sum(formats) }
}

/** Where YouTube's name for a language differs from Dogear's. */
const OTHER_NAMES: Record<string, string[]> = { nb: ['no', 'nn'], he: ['iw'], id: ['in'] }

export function isSameLanguage(theirs: string, ours: string): boolean {
  const main = theirs.toLowerCase().split(/[-_]/)[0] ?? ''
  return main === ours || !!OTHER_NAMES[ours]?.includes(main)
}

/** The subtitles in a language. Those that a person made come before the automatic ones. */
export const tracksFor = (captions: Track[], lang: string): Track[] =>
  captions
    .filter((t) => isSameLanguage(t.lang, lang))
    .sort((a, b) => Number(a.auto) - Number(b.auto) || a.lang.length - b.lang.length)

interface CaptionEvent {
  tStartMs?: number
  dDurationMs?: number
  segs?: { utf8?: string }[]
}

/** Reads YouTube's own kind of subtitles. Each caption becomes one line with its timing. */
export function readCaptions(source: string): Pick<Imported, 'text'> & { cues: Cue[] } {
  const { events = [] } = JSON.parse(source) as { events?: CaptionEvent[] }
  const lines: string[] = []
  const cues: Cue[] = []
  for (const { tStartMs = 0, dDurationMs = 0, segs = [] } of events) {
    const text = cleanText(
      segs
        .map((s) => s.utf8 ?? '')
        .join('')
        .replace(/\s+/g, ' '),
    )
    // Notes such as [Music] aren't spoken.
    if (!text.replace(/\[[^\]]*\]|[♪♫\s]/g, '')) continue
    const cue = { start: tStartMs / 1000, end: (tStartMs + dDurationMs) / 1000 }
    const last = cues.at(-1)
    if (last && lines.at(-1) === text && cue.start - last.end < 0.5) {
      last.end = Math.max(last.end, cue.end)
      continue
    }
    // Automatic ones stay on the screen while the next one is spoken.
    if (last && last.end > cue.start && cue.start > last.start) last.end = cue.start
    lines.push(text)
    cues.push(cue)
  }
  return { text: lines.join('\n'), cues }
}
