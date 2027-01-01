import type { AppDatabase } from '../db'

/** Whether one lesson's audio syncs, whatever the setting for all audio says. */
export interface AudioChoice {
  lessonId: string
  /** Null follows the setting again. */
  on: boolean | null
  at: number
}

export const isAudioChoice = (v: Partial<AudioChoice> | null): v is AudioChoice =>
  typeof v?.lessonId === 'string' &&
  v.lessonId !== '' &&
  [true, false, null].includes(v.on as boolean | null) &&
  typeof v.at === 'number' &&
  Number.isFinite(v.at)

/** The latest choice wins. Every device decides a tie the same way. */
export const isNewerChoice = (theirs: AudioChoice, mine: AudioChoice | undefined) =>
  !mine || theirs.at > mine.at || (theirs.at === mine.at && String(theirs.on) > String(mine.on))

/** Brings choices in. Returns how many changed. */
export async function mergeChoices(db: AppDatabase, choices: AudioChoice[]): Promise<number> {
  return db.transaction('rw', db.audioChoices, async () => {
    const mine = await db.audioChoices.bulkGet(choices.map((c) => c.lessonId))
    const changed = choices.filter((c, i) => isNewerChoice(c, mine[i]))
    // Writing nothing would still count as a change to whoever is watching the table.
    if (changed.length > 0) await db.audioChoices.bulkPut(changed)
    return changed.length
  })
}

export async function chooseAudioSync(db: AppDatabase, lessonId: string, on: boolean | null) {
  await db.transaction('rw', db.audioChoices, async () => {
    // Always later than what it replaces, even when another device's clock is ahead.
    const before = (await db.audioChoices.get(lessonId))?.at ?? 0
    await db.audioChoices.put({ lessonId, on, at: Math.max(Date.now(), before + 1) })
  })
}
