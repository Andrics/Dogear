import { type Settings, updateSettings, useSettings } from '../store'
import { AccentsOffer } from './AccentsDownload'
import { ChineseOptions } from './ChineseOptions'
import { SplitterDownload } from './SplitterDownload'

/** How the reader looks and behaves. Each option is one row. */
export function ReaderOptions({ lang }: { lang: string }) {
  const { autoLevel, readings, textSize } = useSettings()
  return (
    <>
      <div className="setting">
        <span>Text size</span>
        <span className="text-size">
          <button
            type="button"
            className="round quiet small-a"
            aria-label="Smaller text"
            disabled={textSize <= 15}
            onClick={() => updateSettings({ textSize: Math.max(15, textSize - 2) })}
          >
            A
          </button>
          <button
            type="button"
            className="round quiet large-a"
            aria-label="Larger text"
            disabled={textSize >= 39}
            onClick={() => updateSettings({ textSize: Math.min(39, textSize + 2) })}
          >
            A
          </button>
        </span>
      </div>
      {lang === 'ja' && (
        <>
          <label className="setting">
            <span>Readings above words</span>
            <select
              value={readings}
              onChange={(e) => updateSettings({ readings: e.target.value as Settings['readings'] })}
            >
              <option value="none">None</option>
              <option value="furigana">Furigana</option>
              <option value="romaji">Romaji</option>
            </select>
          </label>
          {readings !== 'none' && <SplitterDownload />}
          <AccentsOffer />
        </>
      )}
      {lang === 'zh' && <ChineseOptions />}
      <label className="setting">
        <span>
          Start new words at 1
          <small>
            Tapping a new word saves it at level 1. When this is off, you pick the level yourself.
          </small>
        </span>
        <input
          type="checkbox"
          checked={autoLevel}
          onChange={(e) => updateSettings({ autoLevel: e.target.checked })}
        />
      </label>
    </>
  )
}
