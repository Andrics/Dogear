import { answerSplitAgain, useOlderSplits, useSplitAnswer } from '../splitter'
import { toastError } from './Toast'

const lessons = (count: number) => (count === 1 ? '1 lesson' : `${count} lessons`)

const answer = (yes: boolean) => () => answerSplitAgain(yes).catch(toastError)

/** Asks once for each newer way of finding words. Nothing changes until someone says yes. */
export function SplitAgainNotice() {
  const older = useOlderSplits()
  const answered = useSplitAnswer()
  if (older === 0 || answered !== null) return null
  return (
    <aside className="missing-notice" aria-label="A newer way of finding words">
      <h2>Dogear has a newer way of finding Japanese words</h2>
      <p>
        You have {lessons(older)} with words found the old way. Splitting them again can change
        where words begin and end. Your saved words and your corrections stay.
      </p>
      <div className="panel-row">
        <button type="button" onClick={answer(true)}>
          Split them again
        </button>
        <button type="button" className="quiet" onClick={answer(false)}>
          Keep them as they are
        </button>
      </div>
    </aside>
  )
}

/** For changing your mind about it later. */
export function SplitAgainSetting() {
  const older = useOlderSplits()
  const answered = useSplitAnswer()
  if (older === 0) return null
  return (
    <div className="setting">
      <span>
        Lessons with older word splitting
        <small>
          {answered
            ? `${lessons(older)} left. Each one is split again when you see it in the library or open it.`
            : `${lessons(older)}. They keep the words they have until you split them again.`}
        </small>
      </span>
      {!answered && (
        <button type="button" onClick={answer(true)}>
          Split them again
        </button>
      )}
    </div>
  )
}
