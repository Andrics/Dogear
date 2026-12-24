import { useEffect } from 'react'
import { toastError } from './components/Toast'
import type { Study } from './lib/progress'
import { Stopwatch } from './lib/stopwatch'
import { addTime } from './store'

const STEP = 10_000
/** Each save is a change to sync, so there are few. Leaving also saves. */
const SAVE_EVERY = 5 * 60_000

/** Keeps the time spent while something is being studied. */
export function useStudyTime(lang: string, study: Study | null, playing = false) {
  useEffect(() => {
    if (!study) return
    const watch = new Stopwatch(Date.now(), !document.hidden, playing)
    const save = () => {
      watch.step(Date.now())
      addTime(lang, study, watch.take()).catch(toastError)
    }
    const onTouch = () => watch.touch(Date.now())
    const onVisible = () => {
      watch.show(Date.now(), !document.hidden)
      if (document.hidden) save()
    }
    const stepping = setInterval(() => watch.step(Date.now()), STEP)
    const saving = setInterval(save, SAVE_EVERY)
    const touches = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'scroll'] as const
    // Capturing, because scrolling inside part of a page doesn't reach the window otherwise.
    for (const type of touches) {
      window.addEventListener(type, onTouch, { capture: true, passive: true })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(stepping)
      clearInterval(saving)
      for (const type of touches) window.removeEventListener(type, onTouch, { capture: true })
      document.removeEventListener('visibilitychange', onVisible)
      save()
    }
  }, [lang, study, playing])
}
