import { type Settings, updateSettings, useSettings } from '../store'

/** Only shown while learning Chinese, in Settings and in the reader. */
export function ChineseOptions() {
  const { characters, chineseReadings } = useSettings()
  return (
    <>
      <label className="setting">
        <span>
          Characters
          <small>Your words count in both.</small>
        </span>
        <select
          value={characters}
          onChange={(e) => updateSettings({ characters: e.target.value as Settings['characters'] })}
        >
          <option value="original">As in the lesson</option>
          <option value="simplified">Simplified (简体)</option>
          <option value="traditional">Traditional (繁體)</option>
        </select>
      </label>
      <label className="setting">
        <span>Readings above words</span>
        <select
          value={chineseReadings}
          onChange={(e) =>
            updateSettings({ chineseReadings: e.target.value as Settings['chineseReadings'] })
          }
        >
          <option value="none">None</option>
          <option value="pinyin">Pinyin</option>
          <option value="zhuyin">Zhuyin (Bopomofo)</option>
        </select>
      </label>
    </>
  )
}
