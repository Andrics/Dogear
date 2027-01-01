import type { AppDatabase, AudioState, Recording } from '../db'
import { type AudioChoice, isAudioChoice, isNewerChoice, mergeChoices } from '../lib/audiochoice'
import { typeOfAudio } from '../lib/lesson'
import { AUDIO_COMING } from '../videos'
import { syncList } from './list'
import { arrived, type Held, type Shelf } from './media'
import type { Remote } from './remote'

// The choices for single lessons are kept apart from the lessons. An older version of Dogear
// would leave them out of the lessons it writes, and the two would undo each other's work forever.

const CHOICES = '/audio.json.gz'

/** Brings the choices for single lessons in step. */
export const syncAudioChoices = (db: AppDatabase, remote: Remote) =>
  syncList<AudioChoice>(
    {
      file: CHOICES,
      name: 'choices',
      valid: isAudioChoice,
      key: (choice) => choice.lessonId,
      isNewer: isNewerChoice,
      merge: (choices) => mergeChoices(db, choices),
      all: () => db.audioChoices.toArray(),
      tooNew: 'Your audio was synced by a newer version of Dogear. Update it.',
      damaged: 'The synced list of lessons with audio is damaged, so nothing was changed here.',
    },
    remote,
  )

export const audioChoicesVersion = async (remote: Remote) => (await remote.version(CHOICES)) ?? ''

export interface HeldAudio extends Held {
  recording: Recording
}

function heldAudio(recording: Recording, state: AudioState | undefined): HeldAudio {
  const { name, addedAt, outdated } = recording
  const own = { recording, name, ...(outdated && { outdated }) }
  if (!state || state.of === addedAt) {
    const { synced, replaces, clash } = state ?? {}
    return { ...own, chosenAt: state?.chosenAt ?? addedAt, synced, replaces, clash }
  }
  // Another recording was put in its place since.
  return { ...own, chosenAt: addedAt, replaces: state.synced ?? state.replaces }
}

/** The recordings of lessons. All of them are kept in the app. */
export const audioShelf = (db: AppDatabase): Shelf<HeldAudio> => ({
  kind: 'audio',
  folder: '/audio',
  coming: AUDIO_COMING,
  choices: async (lessons) =>
    (await db.audioChoices.bulkGet(lessons.map((l) => l.id))).map((c) => c?.on ?? null),
  get: async (lessonId) => {
    const recording = await db.recordings.get(lessonId)
    return recording && heldAudio(recording, await db.audioStates.get(lessonId))
  },
  isInside: () => true,
  // The recordings of stories, which also say who is heard. That wouldn't come along.
  isSpare: ({ recording }) => !!recording.voice,
  read: async ({ recording: { blob } }) => ({
    size: blob.size,
    read: async (start, end) => blob.slice(start, end),
  }),
  note: (lessonId, mine, change) =>
    db.transaction('rw', db.audioStates, async () => {
      const of = mine.recording.addedAt
      const before = await db.audioStates.get(lessonId)
      const { chosenAt, synced, replaces, clash } = before?.of === of && before ? before : mine
      await db.audioStates.put({ lessonId, of, chosenAt, synced, replaces, clash, ...change })
    }),
  used: async () => new Set(),
  keep: (lessonId, { version, name }) =>
    db.transaction('rw', db.recordings, db.audioStates, db.videoParts, db.meta, async () => {
      const parts = db.videoParts.where('copy').equals(version)
      const blob = new Blob(
        (await parts.sortBy('n')).map((p) => p.data),
        { type: typeOfAudio(name) },
      )
      const addedAt = Date.now()
      await db.recordings.put({ lessonId, name, blob, addedAt })
      await db.audioStates.put({ lessonId, of: addedAt, synced: version })
      await db.videoParts.where('copy').equals(version).delete()
      await arrived(db, AUDIO_COMING, version)
    }),
})
