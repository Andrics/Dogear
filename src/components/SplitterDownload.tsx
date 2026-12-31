import { useEffect, useState } from 'react'
import { megabytes } from '../dictionaries'
import {
  downloadSplitter,
  isBroken,
  isOutdated,
  offeredSplitter,
  SPLITTER,
  tryAgain,
  useSplitter,
} from '../splitter'
import { DownloadButton } from './DictionaryDownload'
import { toastError } from './Toast'

/** Offers what Japanese readings need, for as long as it isn't here and working. */
export function SplitterDownload() {
  const splitter = useSplitter()
  const size = useOfferedSize(splitter === null, offeredSplitter)
  if (splitter === undefined || (splitter && !isOutdated(splitter) && !isBroken(splitter))) {
    return null
  }
  return (
    <div className="setting-more">
      <p className="hint">
        {splitter && isBroken(splitter)
          ? "Word splitting couldn't start on this device, probably for lack of memory. Your lessons still work without it."
          : splitter
            ? 'This version of Dogear needs newer data for Japanese readings.'
            : `Readings need a download${size ? ` of ${megabytes(size)}` : ''}, once. It also finds whole words, so 食べました is one word instead of four.`}
      </p>
      {splitter && isBroken(splitter) ? (
        <button type="button" onClick={() => tryAgain().catch(toastError)}>
          Try again
        </button>
      ) : (
        <SplitterButton label={splitter ? 'Update' : 'Download'} />
      )}
    </div>
  )
}

export const SplitterButton = ({ label }: { label: string }) => (
  <DownloadButton
    id={SPLITTER}
    what="the Japanese word splitter"
    label={label}
    start={downloadSplitter}
  />
)

/** 0 until it is known. Without a connection everything else still works. */
export function useOfferedSize(
  wanted: boolean,
  offered: (signal: AbortSignal) => Promise<{ size: number } | undefined>,
): number {
  const [size, setSize] = useState(0)
  useEffect(() => {
    if (!wanted) return
    const controller = new AbortController()
    offered(controller.signal).then(
      (offer) => setSize(offer?.size ?? 0),
      () => {},
    )
    return () => controller.abort()
  }, [wanted, offered])
  return size
}
