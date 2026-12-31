import { expect, it, vi } from 'vitest'
import { hasTaiwaneseVoice } from '../../src/speech'

const phone = vi.hoisted(() => ({ languages: [] as string[] }))
vi.mock('../../src/platform', () => ({ isNative: true }))
vi.mock('@capacitor-community/text-to-speech', () => ({
  TextToSpeech: { getSupportedLanguages: async () => ({ languages: phone.languages }) },
}))

it.each([
  [['es-ES', 'zh-CN', 'zh-TW'], true],
  [['zh-CN', 'zh-Hant-TW'], true],
  [['zh-CN', 'yue-HK'], false],
  [['es-ES'], null],
  [[], null],
])('finds a voice from Taiwan on Android among %j', async (languages, found) => {
  phone.languages = languages
  expect(await hasTaiwaneseVoice()).toBe(found)
})
