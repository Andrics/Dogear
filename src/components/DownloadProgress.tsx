export function DownloadProgress(props: {
  label: string
  status: string
  spinning: boolean
  received: number
  /** 0 until it is known. */
  total: number
  onCancel?: (() => void) | undefined
}) {
  return (
    <div className="download">
      <div className="download-status">
        <span className="hint">
          {props.spinning && <span className="spinner" aria-hidden="true" />}
          {props.status}
        </span>
        {props.onCancel && (
          <button type="button" className="link" onClick={props.onCancel}>
            Cancel
          </button>
        )}
      </div>
      <progress aria-label={props.label} max={props.total || 1} value={props.received} />
    </div>
  )
}
