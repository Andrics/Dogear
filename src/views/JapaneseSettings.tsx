import { useEffect, useState } from 'react'
import { offeredAccents, removeAccents, useStoredAccents } from '../accents'
import { AccentsButton } from '../components/AccentsDownload'
import { SplitAgainSetting } from '../components/SplitAgain'
import { SplitterButton, useOfferedSize } from '../components/SplitterDownload'
import { toast, toastError } from '../components/Toast'
import { megabytes } from '../dictionaries'
import type { CatalogEntry } from '../lib/dictfile'
import {
  isBroken,
  isOutdated,
  offeredSplitter,
  removeSplitter,
  tryAgain,
  useSplitter,
} from '../splitter'

/** Only shown to people who are learning Japanese. */
export function JapaneseSettings() {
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
      <SplitAgainSetting />
      <AccentSetting />
    </section>
  )
}

function AccentSetting() {
  const accents = useStoredAccents()
  const [offer, setOffer] = useState<CatalogEntry>()
  useEffect(() => {
    const controller = new AbortController()
    // Without a connection, what is on this device still works.
    offeredAccents(controller.signal).then(setOffer, () => {})
    return () => controller.abort()
  }, [])
  if (accents === undefined) return null
  const newer = accents && offer && offer.file !== accents.file
  return (
    <div className="setting">
      <span>
        Pitch accents
        <small>
          {accents
            ? `On this device, ${megabytes(accents.size)}. Tap a word to see its accent.`
            : `${offer ? `${megabytes(offer.size)}. ` : ''}Shows where the voice goes up and down in a word when you tap it.`}
        </small>
      </span>
      <div className="dictionary-actions">
        {newer && <AccentsButton label="Update accents" />}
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
