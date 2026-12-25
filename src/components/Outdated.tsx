import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { toastError } from './Toast'

/** Says that the text was replaced on another device, and this device's audio or video wasn't. */
export function Outdated({ lessonId, kind }: { lessonId: string; kind: 'audio' | 'video' }) {
  const table = kind === 'audio' ? db.recordings : db.videos
  const outdated = useLiveQuery(
    async () =>
      (await table
        .where('lessonId')
        .equals(lessonId)
        .and((media) => !!media.outdated)
        .count()) > 0,
    [lessonId, table],
  )
  if (!outdated) return null
  return (
    <aside className="outdated">
      <p>
        This lesson got a different text on another device. The {kind} here was added for the old
        one.
      </p>
      <a className="button" href={`#/import/${lessonId}`}>
        Replace the {kind}
      </a>
      <button
        type="button"
        className="quiet"
        onClick={() => table.update(lessonId, { outdated: undefined }).catch(toastError)}
      >
        It still fits
      </button>
    </aside>
  )
}
