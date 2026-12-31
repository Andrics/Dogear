export interface Language {
  /** BCP 47 code used for text segmentation, speech and dictionary lookups. */
  code: string
  name: string
  /** What speakers call it. */
  nativeName: string
  /** Locale handed to the speech engine when it needs a region. */
  speech: string
  rtl?: boolean
  /** Written without spaces between words. */
  unspaced?: boolean
  /** Writes small words and endings onto other words, where dictionaries leave them off. */
  joins?: boolean
  /** Section keys used by English Wiktionary, when they differ from `code`. */
  wiktionary?: string[]
}

export const LANGUAGES: Language[] = [
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', speech: 'ar-SA', rtl: true, joins: true },
  { code: 'ca', name: 'Catalan', nativeName: 'Català', speech: 'ca-ES' },
  { code: 'zh', name: 'Chinese', nativeName: '中文', speech: 'zh-CN', unspaced: true },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština', speech: 'cs-CZ' },
  { code: 'da', name: 'Danish', nativeName: 'Dansk', speech: 'da-DK' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', speech: 'nl-NL' },
  { code: 'en', name: 'English', nativeName: 'English', speech: 'en-US' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi', speech: 'fi-FI' },
  { code: 'fr', name: 'French', nativeName: 'Français', speech: 'fr-FR' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', speech: 'de-DE' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά', speech: 'el-GR' },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית', speech: 'he-IL', rtl: true, joins: true },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', speech: 'hi-IN' },
  { code: 'hu', name: 'Hungarian', nativeName: 'Magyar', speech: 'hu-HU' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', speech: 'id-ID' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', speech: 'it-IT' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', speech: 'ja-JP', unspaced: true },
  { code: 'ko', name: 'Korean', nativeName: '한국어', speech: 'ko-KR', joins: true },
  { code: 'la', name: 'Latin', nativeName: 'Latina', speech: 'la' },
  {
    code: 'nb',
    name: 'Norwegian',
    nativeName: 'Norsk',
    speech: 'nb-NO',
    wiktionary: ['nb', 'no', 'nn'],
  },
  { code: 'fa', name: 'Persian', nativeName: 'فارسی', speech: 'fa-IR', rtl: true },
  { code: 'pl', name: 'Polish', nativeName: 'Polski', speech: 'pl-PL' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', speech: 'pt-BR' },
  { code: 'ro', name: 'Romanian', nativeName: 'Română', speech: 'ro-RO' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', speech: 'ru-RU' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', speech: 'es-ES' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska', speech: 'sv-SE' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', speech: 'tr-TR' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська', speech: 'uk-UA' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', speech: 'vi-VN' },
]

const byCode = new Map(LANGUAGES.map((l) => [l.code, l]))

export function language(code: string): Language {
  return byCode.get(code) ?? { code, name: code, nativeName: code, speech: code }
}

export function isLanguage(code: unknown): code is string {
  return typeof code === 'string' && byCode.has(code)
}
