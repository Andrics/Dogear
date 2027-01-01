// @vitest-environment node
// The database can't store the files that jsdom makes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppDatabase, type Recording } from '../../src/db'
import { chooseAudioSync, mergeChoices } from '../../src/lib/audiochoice'
import { buildLesson } from '../../src/lib/lesson'
import { audioShelf, syncAudioChoices } from '../../src/sync/audio'
import { settleClash, syncMedia } from '../../src/sync/media'
import { MemoryRemote } from './memoryremote'
import { MB, MemoryStore } from './memorystore'

vi.hoisted(() => {
  Object.assign(globalThis, { window: { location: { protocol: 'http:' } } })
})

/** Every recording is added at a time of its own, as in the app. */
let clock = 0

class Device {
  static count = 0
  db = new AppDatabase(`audio-${Device.count++}`)
  shelf = audioShelf(this.db)
  all = true
  problems = new Map<string, string>()

  async sync() {
    await syncAudioChoices(this.db, remote)
    await syncMedia({
      db: this.db,
      store,
      shelf: this.shelf,
      all: () => this.all,
      active: () => true,
      onStored: () => {},
      onTransfer: () => {},
      onProblem: (id, problem) => void this.problems.set(id, problem),
      wait: async () => {},
    })
  }
  add(name: string, size: number, more: Partial<Recording> = {}) {
    const addedAt = Date.now() + ++clock * 10
    return this.db.recordings.put({ lessonId: 'a', name, blob: sound(size), addedAt, ...more })
  }
  async heard() {
    const held = await this.db.recordings.get('a')
    return held && [held.name, held.blob.size]
  }
}

const sound = (size: number) =>
  new Blob([Uint8Array.from({ length: size }, (_, i) => (i * size + (i >> 12)) % 251)])
const bytes = async (blob?: Blob) => Buffer.from((await blob?.arrayBuffer()) ?? new ArrayBuffer(0))
const stored = async () => (await store.stored('/audio')).map((f) => f.name)

let store: MemoryStore
let remote: MemoryRemote
let pc: Device
let phone: Device
beforeEach(async () => {
  store = new MemoryStore()
  remote = new MemoryRemote()
  pc = new Device()
  phone = new Device()
  for (const { db } of [pc, phone]) {
    await db.lessons.add(buildLesson({ title: 'a', text: 'Hola.' }, 'es', { id: 'a' }, 1000))
  }
})
afterEach(async () => {
  await pc.db.delete()
  await phone.db.delete()
})

describe('syncing audio', () => {
  it('sends nothing until it is turned on', async () => {
    pc.all = false
    await pc.add('one.mp3', 1000)
    await pc.sync()
    expect(store.files.size).toBe(0)
  })

  it('brings audio of several parts along whole, and then rests', async () => {
    await phone.add('podcast.mp3', 19 * MB + 7)
    await phone.sync()
    expect([...store.files.keys()]).toEqual(['/audio/a/podcast.mp3'])
    await pc.sync()
    const got = await pc.db.recordings.get('a')
    expect(got).toMatchObject({ name: 'podcast.mp3', blob: { type: 'audio/mpeg' } })
    expect((await bytes(got?.blob)).equals(await bytes(sound(19 * MB + 7)))).toBe(true)
    // The pieces are only needed on the way.
    expect(await pc.db.videoParts.count()).toBe(0)

    const moved = [store.sent, store.got]
    await phone.sync()
    await pc.sync()
    expect([store.sent, store.got]).toEqual(moved)
  })

  it('goes on where it was after a lost connection', async () => {
    await phone.add('podcast.mp3', 20 * MB)
    await phone.sync()
    store.hiccup = (moved) => {
      if (moved >= 10 * MB) throw new Error('offline')
    }
    await expect(pc.sync()).rejects.toThrow('offline')
    expect(await pc.heard()).toBeUndefined()
    store.hiccup = () => {}
    await pc.sync()
    expect(await pc.heard()).toEqual(['podcast.mp3', 20 * MB])
    expect(store.got).toBe(22 * MB)
  })

  it('takes the choice for one lesson to the other device, in both directions', async () => {
    pc.all = phone.all = false
    await phone.add('one.mp3', 1000)
    await chooseAudioSync(phone.db, 'a', true)
    await phone.sync()
    await pc.sync()
    expect(await pc.heard()).toEqual(['one.mp3', 1000])

    await chooseAudioSync(pc.db, 'a', false)
    await pc.sync()
    phone.all = true
    await phone.sync()
    expect(store.files.size).toBe(0)
    expect(await phone.heard()).toEqual(['one.mp3', 1000])
    expect(await pc.heard()).toEqual(['one.mp3', 1000])
  })

  it('passes on replaced audio, also when the one before is from an older version', async () => {
    await pc.add('one.mp3', 1000, { addedAt: undefined })
    await pc.sync()
    await phone.sync()
    await phone.add('two.mp3', 2000)
    await phone.sync()
    expect(await stored()).toEqual(['two.mp3'])
    await pc.sync()
    expect(await pc.heard()).toEqual(['two.mp3', 2000])
  })

  it('brings the old audio back everywhere when replacing it is undone', async () => {
    await pc.add('one.mp3', 1000)
    await pc.sync()
    const before = (await pc.db.recordings.get('a')) as Recording
    await pc.add('two.mp3', 2000)
    await pc.sync()
    await phone.sync()
    await pc.db.recordings.put(before)
    await pc.sync()
    await phone.sync()
    expect(await phone.heard()).toEqual(['one.mp3', 1000])
  })

  it('does not take audio for sent that was replaced while it was on its way', async () => {
    await pc.add('one.mp3', 9 * MB)
    store.hiccup = async (moved) => {
      if (moved > 0 && (await pc.heard())?.[0] === 'one.mp3') await pc.add('two.mp3', 2000)
    }
    await pc.sync()
    store.hiccup = () => {}
    await pc.sync()
    expect(await stored()).toEqual(['two.mp3'])
  })

  it('recognizes the same file on both devices, and sends it once', async () => {
    await pc.add('one.mp3', 1000)
    await phone.add('same.mp3', 1000)
    await pc.sync()
    await phone.sync()
    expect(store.sent).toBe(1000)
    expect(phone.problems.get('a')).toBe('')
  })

  for (const which of ['mine', 'theirs'] as const) {
    it(`asks when both devices have their own, and takes ${which}`, async () => {
      await phone.add('phone.mp3', 2000, { addedAt: undefined })
      await pc.add('pc.mp3', 1000)
      await pc.sync()
      await phone.sync()
      expect(phone.problems.get('a')).toMatch(/different audio/)
      expect(await phone.heard()).toEqual(['phone.mp3', 2000])

      await settleClash(phone.shelf, 'a', which)
      await phone.sync()
      await pc.sync()
      const all = which === 'mine' ? ['phone.mp3', 2000] : ['pc.mp3', 1000]
      expect(phone.problems.get('a')).toBe('')
      expect(await phone.heard()).toEqual(all)
      expect(await pc.heard()).toEqual(all)
      expect(await stored()).toEqual([all[0]])
      expect((await phone.db.audioStates.get('a'))?.clash).toBeUndefined()
    })
  }

  it('does not send the recording of a story, but lets another one replace it', async () => {
    const voice = { name: 'Ana' } as unknown as Recording['voice']
    await phone.add('story.mp3', 1000, { voice })
    await phone.sync()
    expect(store.files.size).toBe(0)
    await pc.add('own.mp3', 2000)
    await pc.sync()
    await phone.sync()
    expect(await phone.heard()).toEqual(['own.mp3', 2000])
    expect((await phone.db.recordings.get('a'))?.voice).toBeUndefined()
  })

  it('keeps audio for an earlier text here until the person says it fits', async () => {
    await pc.add('one.mp3', 1000, { outdated: true })
    await pc.sync()
    expect(store.files.size).toBe(0)
    expect(pc.problems.get('a')).toMatch(/earlier text/)
    await pc.db.recordings.update('a', { outdated: undefined })
    await pc.sync()
    expect(await stored()).toEqual(['one.mp3'])
  })

  it('removes the audio of a deleted lesson from Dropbox', async () => {
    await pc.add('one.mp3', 1000)
    await pc.sync()
    await pc.db.lessons.delete('a')
    await pc.db.recordings.delete('a')
    // A lesson that merely isn't here may still be on its way.
    await pc.sync()
    expect(store.files.size).toBe(1)
    await pc.db.tombstones.put({ id: 'lesson:a', at: Date.now() })
    await pc.sync()
    expect(store.files.size).toBe(0)
  })

  it('says when Dropbox has no room', async () => {
    store.free = MB
    await pc.add('big.mp3', 3 * MB)
    await pc.sync()
    expect(pc.problems.get('a')).toMatch(/1 MB left, and big.mp3 needs 3.1 MB/)
  })
})

describe('choices for single lessons', () => {
  it('end the same in whatever order they arrive', async () => {
    const choices = [
      { lessonId: 'a', on: true, at: 5 },
      { lessonId: 'a', on: false, at: 5 },
      { lessonId: 'a', on: null, at: 4 },
    ]
    for (const choice of choices) await mergeChoices(pc.db, [choice])
    for (const choice of choices.toReversed()) await mergeChoices(phone.db, [choice])
    expect(await pc.db.audioChoices.get('a')).toEqual(await phone.db.audioChoices.get('a'))
  })

  it('refuses a damaged list', async () => {
    await remote.put('/audio.json.gz', new Uint8Array([1, 2, 3]))
    await expect(syncAudioChoices(pc.db, remote)).rejects.toThrow(/damaged/)
  })
})
