import { useState } from 'react'
import { Icon, type IconName } from './Icon'

interface Skip {
  label: string
  icon: IconName
  run: () => void
}

/** Sits in the corner of the reader as a button, and opens into the few things it can do. */
export function MiniPlayer(props: {
  playing: boolean
  onToggle: () => void
  back: Skip
  forward: Skip
  /** Opens audio mode, for a lesson that has it. */
  onEnlarge?: () => void
}) {
  const { playing, onToggle, back, forward, onEnlarge } = props
  const [open, setOpen] = useState(false)

  if (!open) {
    return (
      <div className="mini">
        <button
          type="button"
          className={`leaf mini-open ${playing ? 'playing' : ''}`}
          aria-label="Listen"
          title="Listen"
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          {playing ? (
            <span className="beat" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          ) : (
            <Icon name="headphones" />
          )}
        </button>
      </div>
    )
  }
  const skip = ({ label, icon, run }: Skip) => (
    <button type="button" className="round quiet" aria-label={label} title={label} onClick={run}>
      <Icon name={icon} />
    </button>
  )
  return (
    <section className="mini mini-bar" aria-label="Player">
      {onEnlarge && (
        <button
          type="button"
          className="round quiet"
          aria-label="Audio mode"
          title="Audio mode"
          onClick={onEnlarge}
        >
          <Icon name="enlarge" />
        </button>
      )}
      {skip(back)}
      <button
        type="button"
        className="leaf"
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={onToggle}
      >
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      {skip(forward)}
      <button
        type="button"
        className="round quiet"
        aria-label="Close the player"
        title="Close the player"
        onClick={() => setOpen(false)}
      >
        <Icon name="close" />
      </button>
    </section>
  )
}
