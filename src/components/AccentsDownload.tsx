import { ACCENTS, downloadAccents, offeredAccents, useStoredAccents } from '../accents'
import { megabytes } from '../dictionaries'
import { DownloadButton } from './DictionaryDownload'
import { useOfferedSize } from './SplitterDownload'

/** Offers the pitch accents, for as long as they aren't here. */
export function AccentsOffer() {
  const missing = useStoredAccents() === null
  const size = useOfferedSize(missing, offeredAccents)
  if (!missing) return null
  return (
    <div className="setting">
      <span>
        Pitch accents
        <small>
          Where the voice goes up and down in a word you tap. Needs a download
          {size ? ` of ${megabytes(size)}` : ''}, once.
        </small>
      </span>
      <AccentsButton label="Download" />
    </div>
  )
}

export function AccentsMissing() {
  const size = useOfferedSize(true, offeredAccents)
  return (
    <>
      <p>
        <strong>No pitch accents.</strong> They show where the voice goes up and down in a word.
      </p>
      <AccentsButton label={`Download accents${size ? ` (${megabytes(size)})` : ''}`} />
    </>
  )
}

export const AccentsButton = ({ label }: { label: string }) => (
  <DownloadButton
    id={ACCENTS}
    what="the Japanese pitch accents"
    label={label}
    ready="The Japanese pitch accents are ready"
    start={downloadAccents}
  />
)
