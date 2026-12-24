import { useLayoutEffect, useRef, useState } from 'react'

const GAP = 10
const MARGIN = 8

/** Opens beside the element that `anchor` matches, on the side with the most room. */
export function Popup(props: { anchor: string; children: React.ReactNode }) {
  const { anchor } = props
  const box = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<React.CSSProperties>({ visibility: 'hidden' })

  useLayoutEffect(() => {
    const place = () => {
      const found = [...document.querySelectorAll(anchor)].map((el) => el.getBoundingClientRect())
      const first = found[0]
      const last = found.at(-1)
      if (!box.current || !first || !last) return
      const { innerWidth, innerHeight } = window
      const width = box.current.offsetWidth
      const middle = (first.left + last.right) / 2
      const left = Math.max(MARGIN, Math.min(middle - width / 2, innerWidth - width - MARGIN))
      const above = first.top - GAP - MARGIN
      const below = innerHeight - last.bottom - GAP - MARGIN
      setStyle(
        above > below
          ? { left, bottom: innerHeight - first.top + GAP, maxHeight: above }
          : { left, top: last.bottom + GAP, maxHeight: below },
      )
    }
    place()
    window.addEventListener('resize', place)
    // The text scrolls under it while the line being spoken is kept in view.
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor])

  return (
    <div ref={box} className="popup" style={style}>
      {props.children}
    </div>
  )
}
