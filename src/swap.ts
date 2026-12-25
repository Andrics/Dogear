import { toast, toastError } from './components/Toast'
import { db, type Lesson } from './db'
import { type Content, markOf, nextEdition, otherVersion } from './lib/edition'
import { replaceContent } from './lib/lesson'
import { thisDevice } from './store'
import { attachVideo, type ChosenVideo, holdVideo, putBack } from './videos'

export interface Swap {
  title?: string
  /** What the lesson says from now on, all of it. Left out when only a file is replaced. */
  text?: string
  cues?: Content['cues']
  recording?: File
  video?: ChosenVideo
}

export interface Swapped {
  /** Marks the content the lesson has now. */
  mark: string
  /** Another device had changed the text meanwhile. That one is now a lesson of its own. */
  keptOther: boolean
  undo: () => Promise<void>
}

const TABLES = [db.lessons, db.recordings, db.videos, db.videoHandles]

/**
 * Replaces the text, its timing, the audio or the video of a lesson. All of it happens or none
 * of it, so an interruption can't leave a new text with an old recording. Words, saved
 * sentences and study time belong to the person and not to a lesson, so they are never touched.
 *
 * `seen` is the lesson as the person saw it when they started.
 */
export async function swapContent(
  seen: Lesson,
  change: Swap,
  seenMark = markOf(seen),
): Promise<Swapped> {
  const { id } = seen
  const { title, text, cues, recording, video } = change
  return db.transaction('rw', TABLES, async () => {
    const before = await db.lessons.get(id)
    if (!before) throw new Error('This lesson was deleted, so nothing was changed.')
    const heldRecording = recording && (await db.recordings.get(id))
    const heldVideo = video && (await holdVideo(id))

    let after: Lesson
    let keptOther = false
    if (text === undefined) {
      after = { ...before, title: title || before.title, updatedAt: later(before) }
    } else {
      after = replaceContent(before, { title, text, cues }, thisDevice())
      if (markOf(before) !== seenMark && markOf(before) !== markOf(after) && before.text) {
        keptOther = true
        const other = otherVersion(before)
        await db.lessons.put(other)
        const sound = await db.recordings.get(id)
        if (sound) await db.recordings.put({ ...sound, lessonId: other.id })
      }
    }
    await db.lessons.put(after)
    if (recording) {
      await db.recordings.put({ lessonId: id, name: recording.name, blob: recording })
    }
    if (video) await attachVideo(id, video)

    const mark = markOf(after)
    const undo = () =>
      db.transaction('rw', TABLES, async () => {
        const now = await db.lessons.get(id)
        if (!now || markOf(now) !== mark) {
          throw new Error('The lesson changed again since, so nothing was undone.')
        }
        const at = later(now)
        const back = markOf(before) !== mark
        await db.lessons.put({
          ...(back ? { ...before, edition: nextEdition(now, before, thisDevice(), at) } : now),
          title: before.title,
          openedAt: now.openedAt,
          ...(now.videoSync && { videoSync: now.videoSync }),
          updatedAt: at,
        })
        if (heldRecording) await db.recordings.put(heldRecording)
        else if (recording) await db.recordings.delete(id)
        if (heldVideo) await putBack(id, heldVideo)
      })
    return { mark, keptOther, undo }
  })
}

const later = (lesson: Lesson) => Math.max(Date.now(), lesson.updatedAt + 1)

export const KEPT_OTHER =
  'Another device changed this lesson too. That version is now a lesson of its own.'

/** The same, and tells the person about it. */
export async function swap(seen: Lesson, change: Swap) {
  const { keptOther, undo } = await swapContent(seen, change)
  toast(keptOther ? KEPT_OTHER : 'Lesson changed', {
    label: 'Undo',
    run: () => undo().catch(toastError),
  })
}
