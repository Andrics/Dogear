import { describe, expect, it } from 'vitest'
import {
  type Format,
  isSameLanguage,
  readCaptions,
  soundChoices,
  tracksFor,
  videoChoices,
  videoIdIn,
  withSound,
} from '../../src/youtube/formats'

const format = (id: string, change: Partial<Format>): Format => ({
  id,
  video: false,
  audio: false,
  type: 'mp4',
  codec: '',
  height: 0,
  fps: 0,
  hdr: false,
  rate: 100,
  size: 10,
  rank: 0,
  ...change,
})
const film = (id: string, height: number, codec: string, change: Partial<Format> = {}) =>
  format(id, {
    video: true,
    height,
    codec,
    type: codec.startsWith('vp') ? 'webm' : 'mp4',
    fps: 25,
    ...change,
  })
const sound = (id: string, rate: number, type: 'mp4' | 'webm', change: Partial<Format> = {}) =>
  format(id, { audio: true, codec: type === 'mp4' ? 'mp4a.40.2' : 'opus', rate, type, ...change })

const ids = (choice: { formats: Format[] } | undefined) => choice?.formats.map((f) => f.id)

describe('links', () => {
  it('finds the video in every kind of link', () => {
    for (const link of [
      'https://www.youtube.com/watch?v=eRsGyueVLvQ',
      'https://m.youtube.com/watch?app=desktop&v=eRsGyueVLvQ&t=10s',
      'youtube.com/watch?list=PL1&v=eRsGyueVLvQ',
      ' https://youtu.be/eRsGyueVLvQ?si=abc ',
      'https://www.youtube.com/shorts/eRsGyueVLvQ',
      'https://www.youtube.com/live/eRsGyueVLvQ?feature=share',
      'https://www.youtube-nocookie.com/embed/eRsGyueVLvQ',
      'https://music.youtube.com/watch?v=eRsGyueVLvQ',
      'eRsGyueVLvQ',
    ]) {
      expect(videoIdIn(link), link).toBe('eRsGyueVLvQ')
    }
  })

  it('takes nothing else', () => {
    for (const link of [
      '',
      'gato',
      'https://www.youtube.com/playlist?list=PL1234567890',
      'https://www.youtube.com/@someone',
      'https://example.com/watch?v=eRsGyueVLvQ',
      'https://youtube.com.example.com/watch?v=eRsGyueVLvQ',
      'https://youtu.be/--exec',
      'https://www.youtube.com/watch?v=eRsGyueVLvQ%20--exec',
      'https://',
    ]) {
      expect(videoIdIn(link), link).toBeNull()
    }
  })
})

describe('qualities', () => {
  const sounds = [sound('140', 129, 'mp4'), sound('139', 49, 'mp4'), sound('251', 131, 'webm')]

  it('offers each height once, the best first, in the form that plays on most devices', () => {
    const choices = videoChoices([
      film('av1', 1080, 'av01.0.08M.08'),
      film('vp9', 1080, 'vp9'),
      film('avc', 1080, 'avc1.640028'),
      film('4k', 2160, 'vp9'),
      film('small', 360, 'avc1.4d401e'),
      ...sounds,
    ])
    expect(choices.map((c) => c.height)).toEqual([2160, 1080, 360])
    expect(choices.map(ids)).toEqual([
      ['4k', '251'],
      ['avc', '140'],
      ['small', '140'],
    ])
    expect(choices[0]?.size).toBe(20)
  })

  it('prefers smooth video, and avoids colours for special screens', () => {
    const [best] = videoChoices([
      film('hdr', 1080, 'vp09.02', { fps: 60, hdr: true }),
      film('slow', 1080, 'avc1'),
      film('smooth', 1080, 'vp9', { fps: 50 }),
      ...sounds,
    ])
    expect(ids(best)).toEqual(['smooth', '251'])
  })

  it('leaves out what has no sound to go with it, and what is too big', () => {
    const vp9 = film('vp9', 720, 'vp9')
    const whole = film('18', 360, 'avc1', { audio: true })
    expect(videoChoices([vp9, whole, sound('140', 129, 'mp4')]).map(ids)).toEqual([['18']])
    const big = film('big', 1080, 'avc1', { size: 3000 })
    expect(videoChoices([big, whole, ...sounds], 1000).map(ids)).toEqual([['18']])
  })

  it('lets the person pick another sound', () => {
    const [choice] = videoChoices([film('v', 720, 'avc1'), ...sounds])
    expect(choice?.sounds.map((f) => f.id)).toEqual(['140', '139'])
    expect(choice && ids(withSound(choice, sounds[1]))).toEqual(['v', '139'])
    // It is of the other type, so it can't go with this video.
    expect(choice && ids(withSound(choice, sounds[2]))).toEqual(['v', '140'])
  })

  it('offers the original sound, and not two that sound the same', () => {
    const original = { rank: 10 }
    const choices = soundChoices([
      sound('dubbed', 200, 'mp4', { rank: -1 }),
      sound('251', 131, 'webm', original),
      sound('140', 129, 'mp4', original),
      sound('249', 50, 'webm', original),
      sound('139', 49, 'mp4', original),
    ])
    expect(choices.map(ids)).toEqual([['140'], ['139']])
  })

  it('prefers m4a for only the sound, unless it is much worse or dubbed', () => {
    const opus = sound('251', 160, 'webm')
    const first = (...formats: Format[]) => soundChoices(formats).map(ids)[0]
    expect(first(opus, sound('140', 130, 'mp4'))).toEqual(['140'])
    expect(first(opus, sound('139', 49, 'mp4'))).toEqual(['251'])
    expect(first(opus, sound('140', 130, 'mp4', { rank: -1 }))).toEqual(['251'])
    expect(first(opus)).toEqual(['251'])
    expect(soundChoices([])).toEqual([])
  })
})

describe('subtitles', () => {
  it('puts those that a person made first, in the language being learned', () => {
    const auto = { id: 'es-orig', lang: 'es', auto: true }
    const track = (lang: string) => ({ id: lang, lang, auto: false })
    const found = tracksFor([auto, track('en'), track('es-419'), track('es')], 'es')
    expect(found.map((t) => t.id)).toEqual(['es', 'es-419', 'es-orig'])
    expect(tracksFor([track('en')], 'es')).toEqual([])
  })

  it('knows the other names of languages', () => {
    expect(isSameLanguage('zh-Hant-TW', 'zh')).toBe(true)
    expect(isSameLanguage('no', 'nb')).toBe(true)
    expect(isSameLanguage('iw', 'he')).toBe(true)
    expect(isSameLanguage('est', 'es')).toBe(false)
  })

  it('makes one line of each caption', () => {
    const events = [
      { tStartMs: 0, dDurationMs: 100, id: 1 },
      { tStartMs: 500, dDurationMs: 1500, segs: [{ utf8: 'Hola,\n' }, { utf8: 'gato.' }] },
      { tStartMs: 3000, dDurationMs: 1000, segs: [{ utf8: '\n' }] },
      { tStartMs: 3000, dDurationMs: 1000, segs: [{ utf8: '[Música]' }] },
      { tStartMs: 5000, dDurationMs: 1000, segs: [{ utf8: '- [Ana] ¿Sí?' }] },
      { tStartMs: 6000, dDurationMs: 1000, segs: [{ utf8: '- [Ana] ¿Sí?' }] },
    ]
    expect(readCaptions(JSON.stringify({ events }))).toEqual({
      text: 'Hola, gato.\n- [Ana] ¿Sí?',
      cues: [
        { start: 0.5, end: 2 },
        { start: 5, end: 7 },
      ],
    })
  })

  it('ends an automatic line where the next one starts', () => {
    const events = [
      { tStartMs: 0, dDurationMs: 5000, segs: [{ utf8: 'había' }, { utf8: ' una vez' }] },
      { tStartMs: 2000, dDurationMs: 10, aAppend: 1, segs: [{ utf8: '\n' }] },
      { tStartMs: 2010, dDurationMs: 4000, segs: [{ utf8: 'un gato' }] },
    ]
    const { text, cues } = readCaptions(JSON.stringify({ events }))
    expect(text).toBe('había una vez\nun gato')
    expect(cues).toEqual([
      { start: 0, end: 2.01 },
      { start: 2.01, end: 6.01 },
    ])
  })
})
