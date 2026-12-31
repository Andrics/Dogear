import { updateSettings, useSettings } from '../store'
import { AccentsOffer } from './AccentsDownload'
import { ChineseOptions } from './ChineseOptions'
import { Icon } from './Icon'
import { ReadingsChoice } from './ReadingsChoice'
import { SplitterDownload } from './SplitterDownload'

/** How the reader looks and behaves. Each option is one row. */
export function ReaderOptions(props: {
  lang: string
  /** The lesson whose recording has subtitles, or could have them. */
  subtitles?: { id: string; made: boolean } | undefined
}) {
  const { lang, subtitles } = props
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
          <ReadingsChoice lang="ja" className="setting">
            Readings above words
          </ReadingsChoice>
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
      {subtitles && (
        <div className="setting">
          <span>Subtitles</span>
          <a
            className="button"
            href={`#/subtitles/${subtitles.id}`}
            aria-label={subtitles.made ? 'Edit subtitles' : 'Make subtitles'}
          >
            <Icon name="captions" />
            {subtitles.made ? 'Edit' : 'Make'}
          </a>
        </div>
      )}
    </>
  )
}
