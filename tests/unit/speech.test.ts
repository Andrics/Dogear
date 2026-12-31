import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hasTaiwaneseVoice, speak } from '../../src/speech'
import { updateSettings } from '../../src/store'

let voices: string[] = []
let spoken: SpeechSynthesisUtterance[] = []

beforeEach(() => {
  spoken = []
  vi.stubGlobal('SpeechSynthesisUtterance', class {})
  vi.stubGlobal('speechSynthesis', {
    cancel() {},
    getVoices: () => voices.map((lang) => ({ lang })),
    speak(utterance: SpeechSynthesisUtterance) {
      spoken.push(utterance)
      utterance.onend?.({} as SpeechSynthesisEvent)
    },
  })
})
afterEach(() => vi.unstubAllGlobals())

const voiceFor = async (chineseReadings: 'none' | 'pinyin' | 'zhuyin', lang = 'zh') => {
  await updateSettings({ chineseReadings })
  await speak('你好', lang, 1)
  return [spoken.at(-1)?.voice?.lang, spoken.at(-1)?.lang]
}

it('reads with a voice from Taiwan when zhuyin is shown', async () => {
  voices = ['es-ES', 'zh-CN', 'zh-HK', 'zh_TW']
  expect(await voiceFor('zhuyin')).toEqual(['zh_TW', 'zh-TW'])
  expect(await voiceFor('pinyin')).toEqual(['zh-CN', 'zh-CN'])
  expect(await voiceFor('none')).toEqual(['zh-CN', 'zh-CN'])
  expect(await voiceFor('zhuyin', 'es')).toEqual(['es-ES', 'es-ES'])
})

it('keeps the usual voice when there is none from Taiwan', async () => {
  voices = ['zh-HK', 'zh-CN']
  expect(await voiceFor('zhuyin')).toEqual(['zh-CN', 'zh-CN'])
})

it('knows whether there is a voice from Taiwan', async () => {
  voices = ['zh-CN', 'zh-HK']
  expect(await hasTaiwaneseVoice()).toBe(false)
  for (const taiwanese of ['zh-TW', 'zh_TW', 'cmn-Hant-TW']) {
    voices = ['zh-CN', taiwanese]
    expect(await hasTaiwaneseVoice()).toBe(true)
  }
})
