import { offeredAccents, removeAccents, useStoredAccents } from '../accents'
import { AccentsButton } from '../components/AccentsDownload'
import { SplitterButton, useOfferedSize } from '../components/SplitterDownload'
import { toast, toastError } from '../components/Toast'
import { megabytes } from '../dictionaries'
import {
  isBroken,
  isOutdated,
  offeredSplitter,
  removeSplitter,
  tryAgain,
  useSplitter,
} from '../splitter'
import { type Settings, updateSettings, useSettings } from '../store'

/** Only shown to people who are learning Japanese. */
export function JapaneseSettings() {
  const { readings } = useSettings()
  const splitter = useSplitter()
  const size = useOfferedSize(splitter === null, offeredSplitter)
  if (splitter === undefined) return null
  return (
    <section className="settings" aria-label="Japanese">
      <h2>Japanese</h2>
      <div className="setting">
        <span>
          Word splitting and readings
          <small>
            {!splitter
              ? `${size ? `${megabytes(size)}. ` : ''}Finds whole words in lessons, so 食べました is one word instead of four, and knows how they are read.`
              : isBroken(splitter)
                ? "It couldn't start on this device, probably for lack of memory."
                : isOutdated(splitter)
                  ? 'It needs an update to work with this version of Dogear.'
                  : `On this device, ${megabytes(splitter.size)}`}
          </small>
        </span>
        <div className="dictionary-actions">
          {!splitter && <SplitterButton label="Download" />}
          {splitter && isOutdated(splitter) && <SplitterButton label="Update" />}
          {splitter && isBroken(splitter) && (
            <button type="button" onClick={() => tryAgain().catch(toastError)}>
              Try again
            </button>
          )}
          {splitter && (
            <button
              type="button"
              className="quiet"
              aria-label="Remove the Japanese word splitter"
              onClick={() =>
                removeSplitter()
                  .then(() => toast(`Removed. That freed ${megabytes(splitter.size)}.`))
                  .catch(toastError)
              }
            >
              Remove
            </button>
          )}
        </div>
      </div>
      <label className="setting">
        <span>
          Readings above words
          <small>Shown in the reader. It needs the download.</small>
        </span>
        <select
          value={readings}
          onChange={(e) => updateSettings({ readings: e.target.value as Settings['readings'] })}
        >
          <option value="none">None</option>
          <option value="furigana">Furigana</option>
          <option value="romaji">Romaji</option>
        </select>
      </label>
      <AccentSetting />
    </section>
  )
}

function AccentSetting() {
  const accents = useStoredAccents()
  const size = useOfferedSize(accents === null, offeredAccents)
  if (accents === undefined) return null
  return (
    <div className="setting">
      <span>
        Pitch accents
        <small>
          {accents
            ? `On this device, ${megabytes(accents.size)}. Tap a word to see its accent.`
            : `${size ? `${megabytes(size)}. ` : ''}Shows where the voice goes up and down in a word when you tap it.`}
        </small>
      </span>
      <div className="dictionary-actions">
        {accents ? (
          <button
            type="button"
            className="quiet"
            aria-label="Remove the Japanese pitch accents"
            onClick={() =>
              removeAccents()
                .then(() => toast(`Removed. That freed ${megabytes(accents.size)}.`))
                .catch(toastError)
            }
          >
            Remove
          </button>
        ) : (
          <AccentsButton label="Download" />
        )}
      </div>
    </div>
  )
}
