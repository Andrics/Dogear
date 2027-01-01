import type { AppDatabase, Video } from '../db'
import { COMING } from '../videos'
import { arrived, type Shelf } from './media'

/** The videos on this device. Only the ones that came in by syncing are kept in the app. */
export const videoShelf = (db: AppDatabase, read: Shelf<Video>['read']): Shelf<Video> => ({
  kind: 'video',
  folder: '/videos',
  coming: COMING,
  choices: async (lessons) => lessons.map((l) => l.videoSync?.on ?? null),
  get: (lessonId) => db.videos.get(lessonId),
  isInside: (video) => !!video.copy,
  isSpare: () => false,
  read,
  note: (lessonId, _, change) => db.videos.update(lessonId, change),
  used: async () => new Set((await db.videos.toArray()).map((v) => v.copy)),
  keep: (lessonId, { version: copy, name }) =>
    db.transaction('rw', db.videos, db.videoHandles, db.videoParts, db.meta, async () => {
      const before = await db.videos.get(lessonId)
      await db.videos.put({ lessonId, name, time: before?.time ?? 0, synced: copy, copy })
      await db.videoHandles.delete(lessonId)
      if (before?.copy && before.copy !== copy) {
        await db.videoParts.where('copy').equals(before.copy).delete()
      }
      await arrived(db, COMING, copy)
    }),
})
