// What yt-dlp says, in the few words that the page needs.

/** @typedef {'blocked' | 'unreachable' | 'damaged' | 'space' | 'cancelled' | 'private' | 'gone' | 'age' | 'members' | 'country' | 'drm' | 'live' | 'captcha' | 'refused' | 'failed'} Problem */

/**
 * Why yt-dlp gave up. The first match counts, so what must never be tried again comes first.
 * @type {[Problem, RegExp][]}
 */
const REASONS = [
  ['blocked', /HTTP Error 429|Too Many Requests|rate.?limited|not a bot|captcha|try again later/i],
  ['space', /No space left|Errno 28|WinError 112|not enough space/i],
  ['drm', /DRM/],
  ['age', /confirm your age|age.restricted|inappropriate for some users/i],
  ['members', /members.only|join this channel|Music Premium|requires payment|rent(al)? |purchase/i],
  ['private', /private video|video is private/i],
  ['country', /in your country|geo.?restrict|not available from your location/i],
  ['live', /live event will begin|Premieres in|is live|live stream recording is not/i],
  ['gone', /unavailable|has been removed|no longer available|does not exist|terminated/i],
  ['refused', /HTTP Error 403|Forbidden|Requested format is not available|No video formats/i],
  [
    'unreachable',
    /getaddrinfo|Failed to resolve|timed out|Connection|Unable to download|Network is|SSL|EOF/i,
  ],
]

/** @param {string} log @returns {Problem} */
export function problemIn(log) {
  // Warnings are about things that yt-dlp got around, unless it still stopped.
  const errors = log.split('\n').filter((line) => line.startsWith('ERROR'))
  const text = errors.join('\n')
  return REASONS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'failed'
}

const PROTOCOLS = ['https', 'http_dash_segments']
/** @param {any} f @param {string} key */
const has = (f, key) => !!f[key] && f[key] !== 'none'

/**
 * The number that YouTube calls a quality by, such as 1080. It isn't the height: a film in
 * 1080p can be 818 high, because it is wider than most videos.
 * @param {any} f
 */
function nameOfSize(f) {
  const named = /^(\d{3,4})p/.exec(f.format_note ?? '')?.[1]
  if (named) return Number(named)
  const sides = [f.width ?? 0, f.height ?? 0].sort((a, b) => a - b)
  return Math.round(Math.max(sides[0], (sides[1] * 9) / 16))
}

/** @param {any} f @returns {Format[]} */
function readFormat(f) {
  const video = has(f, 'vcodec')
  const audio = has(f, 'acodec')
  const type = f.ext === 'webm' ? 'webm' : f.ext === 'mp4' || f.ext === 'm4a' ? 'mp4' : ''
  if (!type || (!video && !audio) || f.has_drm || !PROTOCOLS.includes(f.protocol)) return []
  return [
    {
      id: String(f.format_id),
      video,
      audio,
      type,
      codec: String(video ? f.vcodec : f.acodec),
      height: video ? nameOfSize(f) : 0,
      fps: Math.round(f.fps ?? 0),
      hdr: video && !!f.dynamic_range && f.dynamic_range !== 'SDR',
      // Thousands of bits a second.
      rate: Math.round(f.tbr ?? f.abr ?? 0),
      size: f.filesize ?? f.filesize_approx ?? 0,
      // A dubbed or described track comes after the original one, and a compressed one after both.
      rank: (f.language_preference ?? 0) - (/drc/i.test(`${f.format_id} ${f.format_note}`) ? 1 : 0),
    },
  ]
}

/** @typedef {{ id: string, video: boolean, audio: boolean, type: string, codec: string, height: number, fps: number, hdr: boolean, rate: number, size: number, rank: number }} Format */

/** @param {any} info what `yt-dlp -J` prints */
export function readInfo(info) {
  /** @param {any} lists @param {boolean} auto */
  const tracks = (lists, auto) =>
    Object.entries(lists ?? {}).flatMap(([code, files]) => {
      if (!files.some((/** @type {any} */ file) => file.ext === 'json3')) return []
      // Automatic captions come in every language there is, by machine translation. Only the one
      // that YouTube heard goes with the sound.
      if (code === 'live_chat' || (auto && !code.endsWith('-orig'))) return []
      // People's own tracks can have a random name behind the language.
      return { id: code, lang: code.replace(/-orig$|-[\w-]{11}$/, ''), auto }
    })
  const auto = tracks(info.automatic_captions, true)
  const heard = info.language
  // With only one language heard, some videos have it without the ending.
  if (auto.length === 0 && heard && info.automatic_captions?.[heard]) {
    auto.push({ id: heard, lang: heard, auto: true })
  }
  return {
    id: String(info.id),
    title: String(info.title ?? ''),
    author: String(info.channel ?? info.uploader ?? ''),
    duration: Number(info.duration) || 0,
    lang: typeof heard === 'string' ? heard : '',
    license: typeof info.license === 'string' ? info.license : '',
    live: info.live_status === 'is_live' || info.live_status === 'is_upcoming',
    formats: /** @type {Format[]} */ ((info.formats ?? []).flatMap(readFormat)),
    captions: [...tracks(info.subtitles, false), ...auto],
  }
}

/** A name that every system takes for a file. @param {string} title @param {string} id */
export function fileNameFor(title, id) {
  const safe = title
    // biome-ignore lint/suspicious/noControlCharactersInRegex: they can't be in a name
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const short = [...safe].slice(0, 80).join('').trim()
  return `${short ? `${short} ` : ''}[${id}]`
}
