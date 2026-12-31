import { useEffect, useState } from 'react'
import { toast, toastError } from '../components/Toast'
import { megabytes } from '../dictionaries'
import { useJob } from './job'
import { MODEL_IDS, NAMES, sizeOf } from './models'
import { ask, canListen, type Info } from './native'

/** What was downloaded for automatic subtitles, to get the space back. */
export function ListeningSettings() {
  const { stage } = useJob()
  const [info, setInfo] = useState<Info>()
  // biome-ignore lint/correctness/useExhaustiveDependencies: a download may have come in
  useEffect(() => {
    if (canListen) ask('info').then(setInfo, () => {})
  }, [stage])

  const kept = MODEL_IDS.filter((id) => info?.models.includes(id))
  if (kept.length === 0) return null
  return (
    <section className="settings" aria-label="Automatic subtitles">
      <h2>Automatic subtitles</h2>
      <p>Dogear listens with these. They stay on this device until you remove them.</p>
      <ul className="dictionaries">
        {kept.map((id) => (
          <li key={id} className="setting">
            <span>
              {NAMES[id]}
              <small>On this device, {megabytes(sizeOf(id))}</small>
            </span>
            <button
              type="button"
              className="quiet"
              aria-label={`Remove ${NAMES[id]}`}
              disabled={stage !== 'idle'}
              onClick={() =>
                ask('remove', { model: id })
                  .then(() => ask('info'))
                  .then(setInfo)
                  .then(() => toast(`Removed. That freed ${megabytes(sizeOf(id))}.`))
                  .catch(toastError)
              }
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
