import { useEffect, useRef } from 'react'

/** A button in the head of a lesson that opens a small panel under it. */
export function HeadMenu(props: {
  label: string
  button: React.ReactNode
  open: boolean
  onOpen: (open: boolean) => void
  children: React.ReactNode
}) {
  const { label, open, onOpen } = props
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onOpen(false)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [open, onOpen])

  return (
    <div className="head-menu" ref={box}>
      <button
        type="button"
        className="round quiet"
        aria-label={label}
        aria-expanded={open}
        onClick={() => onOpen(!open)}
      >
        {props.button}
      </button>
      {open && (
        <section className="head-menu-items" aria-label={label}>
          {props.children}
        </section>
      )}
    </div>
  )
}
