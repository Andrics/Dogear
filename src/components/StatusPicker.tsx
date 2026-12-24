import { IGNORED, KNOWN, STATUS_NAMES, type Status } from '../lib/terms'

const CHOICES: { status: Status; label: string }[] = [
  { status: 1, label: '1' },
  { status: 2, label: '2' },
  { status: 3, label: '3' },
  { status: 4, label: '4' },
  { status: KNOWN, label: 'Known' },
  { status: IGNORED, label: 'Ignore' },
]

export function StatusPicker(props: { value: Status | null; onChange: (status: Status) => void }) {
  return (
    <fieldset className="stages">
      <legend className="sr-only">How well do you know it?</legend>
      {CHOICES.map(({ status, label }) => (
        <button
          key={status}
          type="button"
          className={`stage stage-${status}`}
          aria-pressed={props.value === status}
          aria-label={STATUS_NAMES[status]}
          title={STATUS_NAMES[status]}
          onClick={() => props.onChange(status)}
        >
          {label}
        </button>
      ))}
    </fieldset>
  )
}
