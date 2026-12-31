import { type Settings, updateSettings, useSettings } from '../store'

/** Languages that can show how their words are read. */
export const hasReadings = (lang: string) => lang === 'ja' || lang === 'zh'

const CHOICES = {
  ja: { none: 'None', furigana: 'Furigana', romaji: 'Romaji' },
  zh: { none: 'None', pinyin: 'Pinyin', zhuyin: 'Zhuyin (Bopomofo)' },
}

/** Picks what shows above words. The children say what it is. */
export function ReadingsChoice(props: {
  lang: string
  className?: string
  children: React.ReactNode
}) {
  const { chineseReadings, readings } = useSettings()
  const chinese = props.lang === 'zh'
  return (
    <label className={props.className}>
      <span>{props.children}</span>
      <select
        value={chinese ? chineseReadings : readings}
        onChange={(e) => {
          const { value } = e.target
          void updateSettings(
            chinese
              ? { chineseReadings: value as Settings['chineseReadings'] }
              : { readings: value as Settings['readings'] },
          )
        }}
      >
        {Object.entries(chinese ? CHOICES.zh : CHOICES.ja).map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
