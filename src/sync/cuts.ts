import type { AppDatabase } from '../db'
import { type Cut, isCut, isNewerCut, mergeCuts } from '../lib/cuts'
import { syncList } from './list'
import type { Remote } from './remote'

// How the person joined and split words.

const FILE = '/corrections.json.gz'

/** Brings corrections in step. */
export const syncCuts = (db: AppDatabase, remote: Remote) =>
  syncList<Cut>(
    {
      file: FILE,
      name: 'corrections',
      valid: isCut,
      key: (cut) => cut.id,
      isNewer: isNewerCut,
      merge: (cuts) => mergeCuts(db, cuts),
      all: () => db.cuts.toArray(),
      tooNew: 'Your corrected words were synced by a newer version of Dogear. Update it.',
      damaged: 'The synced corrections of words are damaged, so none were changed here.',
    },
    remote,
  )

export const cutsVersion = async (remote: Remote) => (await remote.version(FILE)) ?? ''
