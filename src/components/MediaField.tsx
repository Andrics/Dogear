import type { ReactNode } from 'react'
import { chooseFile } from '../platform'
import { type ChosenVideo, chooseVideo } from '../videos'
import { Icon } from './Icon'
import { toastError } from './Toast'

export const chooseAudio = () => chooseFile('audio/*')

/** What a file is called, to use as a title. */
export const withoutType = (file: { name: string } | null) =>
  file?.name.replace(/\.[^.]+$/, '') ?? ''

/** Where a recording or a video is chosen for a lesson. */
export function MediaField<T extends { name: string }>(props: {
  label: string
  kind: 'audio' | 'video'
  choose: () => Promise<T | null | undefined>
  chosen: T | null
  /** What the lesson has already. */
  current?: string | undefined
  onChange: (chosen: T | null) => void
  children?: ReactNode
}) {
  const { label, kind, choose, chosen, current, onChange, children } = props
  return (
    <fieldset className="field media-field">
      <legend>{label}</legend>
      <div className="panel-row">
        <button
          type="button"
          onClick={() => choose().then((next) => next && onChange(next), toastError)}
        >
          <Icon name={kind === 'audio' ? 'sound' : 'video'} />
          {chosen
            ? 'Choose another'
            : current
              ? `Replace the ${kind}`
              : kind === 'audio'
                ? 'Choose audio'
                : 'Choose a video'}
        </button>
        {current && !chosen && <span className="file-name">{current}</span>}
        {chosen && (
          <>
            <span className="file-name">{chosen.name}</span>
            <button
              type="button"
              className="quiet"
              aria-label={current ? `Keep the ${kind} it has` : `Remove the ${kind}`}
              onClick={() => onChange(null)}
            >
              {current ? 'Keep the old one' : 'Remove'}
            </button>
          </>
        )}
      </div>
      {children && <span className="hint">{children}</span>}
    </fieldset>
  )
}

export function AudioField(props: {
  label: string
  chosen: File | null
  current?: string | undefined
  onChange: (chosen: File | null) => void
}) {
  return (
    <MediaField kind="audio" choose={chooseAudio} {...props}>
      It's copied into Dogear, so it plays even if you move the file.
    </MediaField>
  )
}

export function VideoField(props: {
  label: string
  chosen: ChosenVideo | null
  current?: string | undefined
  onChange: (chosen: ChosenVideo | null) => void
}) {
  return (
    <MediaField kind="video" choose={chooseVideo} {...props}>
      It plays from where it is, so it takes no extra space.
    </MediaField>
  )
}
