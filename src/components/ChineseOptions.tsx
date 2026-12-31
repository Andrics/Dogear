import { type Settings, updateSettings, useSettings } from '../store'
import { ReadingsChoice } from './ReadingsChoice'

/** Only shown while learning Chinese, in Settings and in the reader. */
export function ChineseOptions() {
  const { characters } = useSettings()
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
      <ReadingsChoice lang="zh" className="setting">
        Readings above words
      </ReadingsChoice>
    </>
  )
}
