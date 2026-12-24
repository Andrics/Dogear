import { useEffect, useState } from 'react'

interface Message {
  text: string
  action?: { label: string; run: () => void }
}

let show: (message: Message) => void = () => {}

export function toast(text: string, action?: Message['action']) {
  show({ text, ...(action && { action }) })
}

/** Shows what went wrong in the words of the error. */
export function toastError(error: unknown) {
  toast(error instanceof Error ? error.message : 'Something went wrong.')
}

export function Toaster() {
  const [message, setMessage] = useState<Message | null>(null)
  useEffect(() => {
    show = setMessage
  }, [])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), message.action ? 8000 : 5000)
    return () => clearTimeout(timer)
  }, [message])
  return (
    <div className="toaster" role="status">
      {message && (
        <div className="toast">
          <span>{message.text}</span>
          {message.action && (
            <button
              type="button"
              onClick={() => {
                message.action?.run()
                setMessage(null)
              }}
            >
              {message.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
