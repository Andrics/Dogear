import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react'

/** A finger that rests on a word this long, in milliseconds, selects words instead. */
export const HOLD = 200
/** How far a finger wanders while it only taps. */
const SLACK = 10
/** Android's own back gesture starts this close to the sides. */
const EDGE = 28
/** How far to drag before the page turns, unless the finger flicks it. */
const FAR = 90
const FLICK = 0.4

/** `maybe` until it's clear what the finger is up to. */
type Mode = 'maybe' | 'page' | 'other'

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Turns pages with a finger that drags the sheet sideways. `onTurn` gets 1 for a drag to the
 * left and -1 for one to the right.
 */
export function usePageDrag(props: {
  sheet: RefObject<HTMLElement | null>
  /** Changes when another page is shown. */
  page: number
  canTurn: (side: 1 | -1) => boolean
  onTurn: (side: 1 | -1) => Promise<unknown>
}) {
  const latest = useRef(props)
  latest.current = props
  const mode = useRef<Mode>('other')
  const started = useRef(0)
  const dragged = useRef(false)
  /** Which way the page left, until the next one comes in from the other side. */
  const leaving = useRef<1 | -1 | null>(null)
  const stop = useRef<(() => void) | null>(null)

  useEffect(() => () => stop.current?.(), [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the new page is there
  useLayoutEffect(() => {
    const el = props.sheet.current
    const side = leaving.current
    if (!el || side === null) return
    leaving.current = null
    for (const animation of el.getAnimations()) animation.cancel()
    el.style.transform = ''
    if (calm()) return
    const from = { transform: `translateX(${side * 60}%)`, opacity: 0 }
    el.animate([from, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'ease-out' })
  }, [props.page])

  const onPointerDown = (e: React.PointerEvent) => {
    stop.current?.()
    dragged.current = false
    mode.current = 'other'
    const el = props.sheet.current
    if (e.pointerType !== 'touch' || !e.isPrimary || !el || leaving.current !== null) return
    if (e.clientX < EDGE || e.clientX > window.innerWidth - EDGE) return

    const { clientX: x, clientY: y, timeStamp, pointerId } = e
    const word = (e.target as HTMLElement).closest<HTMLElement>('[data-t]')
    mode.current = 'maybe'
    started.current = performance.now()
    let recent = { x, at: timeStamp }
    let speed = 0
    // Shows that the word is held, and that dragging on will select more.
    const holding = setTimeout(() => {
      if (word && mode.current === 'maybe') word.dataset.held = ''
    }, HOLD)

    const settle = (dx: number) => {
      el.style.transform = ''
      if (dx && !calm()) {
        el.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], {
          duration: 160,
          easing: 'ease-out',
        })
      }
    }
    const place = (dx: number) => {
      const side = dx < 0 ? 1 : -1
      return latest.current.canTurn(side) ? dx : dx / 5
    }
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      const dx = event.clientX - x
      const dy = event.clientY - y
      if (mode.current === 'maybe') {
        if (Math.hypot(dx, dy) < SLACK) return
        const rested = word && performance.now() - started.current >= HOLD
        mode.current = !rested && Math.abs(dx) > Math.abs(dy) ? 'page' : 'other'
      }
      if (mode.current !== 'page') return
      dragged.current = true
      const passed = event.timeStamp - recent.at
      if (passed > 0) speed = (event.clientX - recent.x) / passed
      recent = { x: event.clientX, at: event.timeStamp }
      el.style.transform = `translateX(${place(dx)}px)`
    }
    const end = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      stop.current?.()
      const paging = mode.current === 'page'
      mode.current = 'other'
      if (!paging) return
      const dx = event.clientX - x
      const side = dx < 0 ? 1 : -1
      const flicked =
        Math.abs(dx) > 30 &&
        speed * dx > 0 &&
        Math.abs(speed) > FLICK &&
        event.timeStamp - recent.at < 80
      const turns =
        event.type === 'pointerup' &&
        latest.current.canTurn(side) &&
        (flicked || Math.abs(dx) > FAR)
      // Android took the drag over, or it went back again.
      if (!turns) return settle(event.type === 'pointerup' ? place(dx) : 0)
      leaving.current = side
      const { page } = latest.current
      const away = `translateX(${-side * 100}%)`
      const left = calm()
        ? Promise.resolve()
        : el.animate([{ transform: el.style.transform }, { transform: away }], {
            duration: 130,
            easing: 'ease-in',
          }).finished
      el.style.transform = away
      left
        .catch(() => {})
        .then(() => latest.current.onTurn(side))
        .catch(() => {})
        .then(() => {
          // The page stays when the text was replaced meanwhile. Never leave it out of sight.
          setTimeout(() => {
            if (leaving.current === null || latest.current.page !== page) return
            leaving.current = null
            settle(0)
          }, 1000)
        })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    stop.current = () => {
      stop.current = null
      clearTimeout(holding)
      if (word) delete word.dataset.held
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }

  return {
    /** For the sheet. */
    handlers: {
      onPointerDownCapture: onPointerDown,
      // Letting go of a page isn't a tap on whatever is under the finger.
      onClickCapture: (e: React.MouseEvent) => {
        if (!dragged.current) return
        dragged.current = false
        e.stopPropagation()
        e.preventDefault()
      },
    },
    /** Whether a finger crossing words is turning the page, or may still be about to. */
    turning: () =>
      mode.current === 'page' ||
      (mode.current === 'maybe' && performance.now() - started.current < HOLD),
  }
}
