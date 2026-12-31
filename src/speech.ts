import { TextToSpeech } from '@capacitor-community/text-to-speech'
import { language } from './lib/languages'
import { isNative } from './platform'
import { getSettings } from './store'

// Android's web view has no speech of its own, so the app there uses the system voices.

let current = 0
let release: () => void = () => {}

export function stopSpeaking() {
  current++
  // Android never answers a request that was stopped, so whoever is waiting is told here.
  release()
  if (isNative) void TextToSpeech.stop().catch(() => {})
  else window.speechSynthesis?.cancel()
}

/** Zhuyin gives the pronunciation of Taiwan, so a voice from there comes first with it. */
const TAIWAN = 'zh-TW'
const fromTaiwan = (lang: string) => lang === 'zh' && getSettings().chineseReadings === 'zhuyin'

const TAIWANESE = /^(zh|zho|cmn)-(.*-)?(tw|twn)$/
const tag = (lang: string) => lang.replaceAll('_', '-').toLowerCase()

function browserVoice(lang: string): SpeechSynthesisVoice | undefined {
  const { speech, code } = language(lang)
  const voices = window.speechSynthesis.getVoices()
  return (
    (fromTaiwan(lang) && voices.find((v) => TAIWANESE.test(tag(v.lang)))) ||
    voices.find((v) => tag(v.lang) === speech.toLowerCase()) ||
    voices.find((v) => tag(v.lang).split('-')[0] === code)
  )
}

/** Whether this device can read a language aloud. Null when it doesn't say. */
export async function hasVoice(lang: string): Promise<boolean | null> {
  if (isNative) {
    return TextToSpeech.isLanguageSupported({ lang: language(lang).speech }).then(
      ({ supported }) => supported,
      () => null,
    )
  }
  if (!window.speechSynthesis) return false
  return (await browserVoices()).length > 0 ? !!browserVoice(lang) : null
}

/** Whether this device has a Chinese voice from Taiwan. Null when it doesn't say. */
export async function hasTaiwaneseVoice(): Promise<boolean | null> {
  if (isNative) {
    // Asked about zh-TW, Android also says yes when it only has Chinese from elsewhere.
    const { languages } = await TextToSpeech.getSupportedLanguages().catch(() => ({
      languages: [] as string[],
    }))
    const chinese = languages.map(tag).filter((l) => /^(zh|zho|cmn)\b/.test(l))
    return chinese.length > 0 ? chinese.some((l) => TAIWANESE.test(l)) : null
  }
  if (!window.speechSynthesis) return false
  const voices = await browserVoices()
  return voices.length > 0 ? voices.some((v) => TAIWANESE.test(tag(v.lang))) : null
}

/** Some browsers list their voices late. Empty when there are still none after a while. */
async function browserVoices(): Promise<SpeechSynthesisVoice[]> {
  for (let i = 0; i < 10; i++) {
    const voices = window.speechSynthesis.getVoices()
    if (voices.length > 0) return voices
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  return []
}

/**
 * Reads text aloud. Resolves to true when it was read to the end, and to false when
 * something else stopped it.
 */
export async function speak(text: string, lang: string, rate: number): Promise<boolean> {
  stopSpeaking()
  const mine = current
  const { speech, name } = language(lang)
  const noVoice = `There is no ${name} voice on this device. You can add one in its text-to-speech settings.`

  if (isNative) {
    const stopped = new Promise<void>((resolve) => {
      release = resolve
    })
    try {
      const taiwan =
        fromTaiwan(lang) &&
        (await TextToSpeech.isLanguageSupported({ lang: TAIWAN }).catch(() => null))?.supported
      if (mine !== current) return false
      const request = { text, lang: taiwan ? TAIWAN : speech, rate }
      await Promise.race([TextToSpeech.speak(request), stopped])
    } catch (error) {
      if (mine !== current) return false
      throw /language|support/i.test(String(error)) ? new Error(noVoice) : error
    }
    return mine === current
  }

  const synth = window.speechSynthesis
  if (!synth) throw new Error("This browser can't read aloud.")
  const voice = browserVoice(lang)
  // Some browsers list their voices late, so only give up once there is a list.
  if (!voice && synth.getVoices().length > 0) throw new Error(noVoice)
  return new Promise((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = voice && fromTaiwan(lang) ? voice.lang.replace('_', '-') : speech
    utterance.rate = rate
    if (voice) utterance.voice = voice
    utterance.onend = () => resolve(mine === current)
    utterance.onerror = (event) => {
      if (mine !== current || event.error === 'canceled' || event.error === 'interrupted') {
        resolve(false)
      } else if (event.error === 'language-unavailable' || event.error === 'voice-unavailable') {
        reject(new Error(noVoice))
      } else {
        reject(new Error('Reading aloud failed.'))
      }
    }
    synth.speak(utterance)
  })
}
