import { type Settings, updateSettings, useSettings } from '../store'
import { useMainlandInstead } from '../voices'
import { ReadingsChoice } from './ReadingsChoice'

/** Which characters lessons show. For Settings and the reader, while learning Chinese. */
export function CharactersChoice() {
  const { characters } = useSettings()
  return (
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
  )
}

/** The reader's options that only Chinese has. */
export function ChineseOptions() {
  const mainlandInstead = useMainlandInstead()
  return (
    <>
      <CharactersChoice />
      <ReadingsChoice lang="zh" className="setting">
        Readings above words
        {mainlandInstead && (
          <small>
            This device has no Taiwanese voice, so a mainland one reads aloud. It can differ from
            the zhuyin.
          </small>
        )}
      </ReadingsChoice>
    </>
  )
}
