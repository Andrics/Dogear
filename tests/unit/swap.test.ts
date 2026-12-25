// @vitest-environment node
// The database can't store the files that jsdom makes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppDatabase, type Lesson } from '../../src/db'
import { editionOf, markOf } from '../../src/lib/edition'
import { buildLesson, replaceContent } from '../../src/lib/lesson'
import { newSentence } from '../../src/lib/sentences'
import { newTerm } from '../../src/lib/terms'
import { syncOnce } from '../../src/sync/engine'
// The sync of versions that don't know about swaps, built from their own source.
import * as v5 from '../fixtures/older/sync-0.5.0.js'
import * as before from '../fixtures/older/sync-before-swaps.js'
import { MemoryRemote } from './memoryremote'

vi.hoisted(() => {
  Object.assign(globalThis, { window: { location: { protocol: 'http:' } } })
})

const A = 'Uno. Dos. Tres. Cuatro. Cinco. Seis.'
const B = 'El gato duerme.\nEl perro come.'
const C = 'La lluvia cae.\nEl sol sale.'
const cues = [
  { start: 0, end: 1 },
  { start: 1, end: 2 },
]

/** One device, with an app of any version. */
class Device {
  static count = 0
  readonly db: AppDatabase
  private older: typeof before | null
  constructor(
    readonly name: string,
    older: typeof before | null = null,
  ) {
    this.older = older
    const Database = older?.AppDatabase ?? AppDatabase
    this.db = new Database(`swap-${Device.count++}`) as AppDatabase
  }
  sync() {
    return (this.older?.syncOnce ?? syncOnce)(this.db, remote)
  }
  async lesson(id = 'a') {
    return (await this.db.lessons.get(id)) as Lesson
  }
  async swap(text: string, at: number, extra: Partial<Lesson> = {}) {
    await this.db.lessons.put(
      replaceContent(await this.lesson(), { text, ...extra }, this.name, at),
    )
  }
  read(position: number, at: number) {
    return this.db.lessons.update('a', { position, furthest: position, updatedAt: at })
  }
  async texts() {
    return (await this.db.lessons.toArray()).map((l) => l.text).sort()
  }
}

let remote: MemoryRemote
let devices: Device[]
const device = (name: string, older?: unknown) => {
  const made = new Device(name, older as typeof before)
  devices.push(made)
  return made
}
beforeEach(() => {
  remote = new MemoryRemote()
  devices = []
})
afterEach(async () => {
  for (const { db } of devices) await db.delete()
})

const word = newTerm({ lang: 'es', text: 'gato', parts: ['gato'], meaning: 'cat' }, 1000)
const card = newSentence({ lang: 'es', text: 'Dos.', meaning: 'Two.' }, 1000)

let cards = true
/** All devices with the same lesson, word and saved sentence. */
async function share(...all: Device[]) {
  const [first] = all as [Device]
  await first.db.lessons.add(buildLesson({ title: 'a', text: A }, 'es', { id: 'a' }, 1000))
  await first.db.terms.add(word)
  // Version 0.5.0 doesn't know saved sentences, and drops them from the synced copy.
  cards = all.every((d) => d.db.sentences)
  if (cards) await first.db.sentences.add(card)
  for (const d of all) await d.sync()
}
/** Syncs until everyone has seen everyone, then makes sure that nobody writes anymore. */
async function settleAll(...all: Device[]) {
  for (let round = 0; round < 3; round++) for (const d of all) await d.sync()
  const { writes } = remote
  for (const d of all) await d.sync()
  expect(remote.writes).toBe(writes)
  const states = await Promise.all(
    all.map(async (d) => {
      const byId = <T extends { id: string }>(items: T[] = []) =>
        items.sort((a, b) => (a.id < b.id ? -1 : 1))
      return {
        lessons: byId(await d.db.lessons.toArray()),
        terms: await d.db.terms.toArray(),
        sentences: (await d.db.sentences?.toArray()) ?? [],
        graves: byId(await d.db.tombstones.toArray()),
      }
    }),
  )
  for (const state of states) {
    expect(state).toEqual(states[0])
    expect(state.terms).toEqual([word])
    if (cards) expect(state.sentences).toEqual([card])
  }
}

describe('a swap on two devices', () => {
  it('survives pages turned in the old text elsewhere, before and after', async () => {
    const [pc, phone] = [device('pc'), device('phone')]
    await share(pc, phone)
    await pc.swap(B, 2000, { cues })
    await phone.read(4, 9000)
    await phone.sync()
    await settleAll(pc, phone)
    expect(await phone.lesson()).toMatchObject({ text: B, cues, position: 0, furthest: 0 })
    expect(await phone.db.lessons.count()).toBe(1)
  })

  it('keeps both texts when both were swapped offline, whoever syncs first', async () => {
    for (const first of [0, 1]) {
      remote = new MemoryRemote()
      const [pc, phone] = [device('pc'), device('phone')]
      await share(pc, phone)
      await pc.swap(B, 2000)
      await phone.swap(C, 3000)
      await (first ? phone : pc).sync()
      await settleAll(pc, phone)
      expect((await pc.lesson()).text).toBe(C)
      expect(await pc.texts()).toEqual([B, C].sort())
    }
  })

  it('does not ask twice about a conflict that a third device sees later', async () => {
    const all = [device('pc'), device('phone'), device('tablet')] as const
    await share(...all)
    const [pc, phone, tablet] = all
    await pc.swap(B, 2000)
    await pc.sync()
    await tablet.sync()
    await phone.swap(C, 3000)
    await phone.sync()
    await settleAll(...all)
    expect(await tablet.texts()).toEqual([B, C].sort())
  })

  it('follows the order of changes and not the clocks', async () => {
    const [pc, phone] = [device('pc'), device('phone')]
    await share(pc, phone)
    await pc.swap(B, 9_000_000)
    await pc.sync()
    await phone.sync()
    await phone.swap(C, 3000)
    await phone.sync()
    await settleAll(pc, phone)
    expect(await pc.texts()).toEqual([C])
  })

  it('can swap back to a text it had before', async () => {
    const [pc, phone] = [device('pc'), device('phone')]
    await share(pc, phone)
    await pc.swap(B, 2000)
    await settleAll(pc, phone)
    await phone.swap(A, 3000)
    await settleAll(pc, phone)
    expect(await pc.texts()).toEqual([A])
  })

  it('takes new timing without losing the place that was read to elsewhere', async () => {
    const [pc, phone] = [device('pc'), device('phone')]
    await share(pc, phone)
    await pc.swap(B, 2000)
    await settleAll(pc, phone)
    await pc.swap(B, 3000, { cues })
    await phone.read(1, 4000)
    await settleAll(pc, phone)
    expect(await pc.lesson()).toMatchObject({ cues, position: 1, furthest: 1 })
  })

  it('does not bring back the other version once it was deleted', async () => {
    const [pc, phone] = [device('pc'), device('phone')]
    await share(pc, phone)
    await pc.swap(B, 2000)
    await phone.swap(C, 3000)
    await settleAll(pc, phone)
    const other = (await pc.db.lessons.toArray()).find((l) => l.id !== 'a') as Lesson
    await pc.db.lessons.delete(other.id)
    await pc.db.tombstones.put({ id: `lesson:${other.id}`, at: 5000 })
    await settleAll(pc, phone)
    expect(await phone.texts()).toEqual([C])
  })

  it('keeps the recording with its own text, and says when it is out of date', async () => {
    const [pc, phone] = [device('pc'), device('phone')]
    await share(pc, phone)
    const recording = { lessonId: 'a', name: 'b.mp3', blob: new Blob(['b']) }
    await pc.db.recordings.put(recording)
    await pc.swap(B, 2000)
    await phone.swap(C, 3000)
    await settleAll(pc, phone)
    const other = (await pc.db.lessons.toArray()).find((l) => l.text === B) as Lesson
    expect(await pc.db.recordings.get(other.id)).toMatchObject({ name: 'b.mp3' })
    expect((await pc.db.recordings.get(other.id))?.outdated).toBeUndefined()
    expect(await pc.db.recordings.get('a')).toMatchObject({ name: 'b.mp3', outdated: true })
  })

  it('does not call a recording out of date for a small correction', async () => {
    const [pc, phone] = [device('pc'), device('phone')]
    await share(pc, phone)
    await phone.db.recordings.put({ lessonId: 'a', name: 'a.mp3', blob: new Blob(['a']) })
    await pc.swap(A.replace('Dos', 'Doce'), 2000)
    await settleAll(pc, phone)
    expect((await phone.db.recordings.get('a'))?.outdated).toBeUndefined()
  })
})

describe('an interrupted sync', () => {
  it('changes nothing for others until the new text is all there', async () => {
    const [pc, phone] = [device('pc'), device('phone')]
    await share(pc, phone)
    await pc.swap(B, 2000)
    for (const step of ['put', 'replace'] as const) {
      const broken = vi.spyOn(remote, step).mockRejectedValue(new Error('offline'))
      await expect(pc.sync()).rejects.toThrow('offline')
      broken.mockRestore()
      await phone.sync()
      expect(await phone.texts()).toEqual([A])
    }
    await settleAll(pc, phone)
    expect(await phone.texts()).toEqual([B])
  })

  it('keeps a swap that is made while a sync is on its way', async () => {
    const [pc, phone] = [device('pc'), device('phone')]
    await share(pc, phone)
    await phone.read(3, 5000)
    await phone.sync()
    const real = remote.read
    remote.read = async (path) => {
      remote.read = real
      const file = await remote.read(path)
      await pc.swap(B, 2000)
      return file
    }
    await pc.sync()
    await settleAll(pc, phone)
    expect(await phone.texts()).toEqual([B])
  })
})

describe.each([
  ['0.5.0', v5],
  ['the version before swaps', before],
])('next to %s', (_, app) => {
  it('gets its swap across, even when the older one keeps turning pages', async () => {
    const [pc, old] = [device('pc'), device('old', app)]
    await share(pc, old)
    await pc.swap(B, 2000, { cues })
    await old.read(4, 9000)
    await settleAll(old, pc)
    expect(await old.lesson()).toMatchObject({ text: B, cues })
    await old.read(1, 10_000)
    await settleAll(old, pc)
    expect(await pc.lesson()).toMatchObject({ text: B, position: 1 })
    expect(await pc.db.lessons.count()).toBe(1)
  })

  it('takes over edits of the new text, without a copy for each', async () => {
    const [pc, old] = [device('pc'), device('old', app)]
    await share(pc, old)
    await pc.swap(B, 2000)
    await settleAll(pc, old)
    // An older version builds the lesson anew, so it doesn't pass on the edition.
    for (const [at, end] of [5000, 6000, 7000].map((t) => [t, `${t}`] as const)) {
      const { id } = await old.lesson()
      const text = `${B}\nLínea ${end}.`
      await old.db.lessons.put(buildLesson({ title: 'a', text }, 'es', { id }, at))
      await settleAll(old, pc)
      expect(await pc.texts()).toEqual([text])
    }
    await old.db.lessons.update('a', {
      cues: [...cues, { start: 2, end: 3 }],
      updatedAt: 8000,
    })
    await settleAll(old, pc)
    expect((await pc.lesson()).cues).toHaveLength(3)
    expect(await pc.db.lessons.count()).toBe(1)
  })

  it('keeps both texts when the older one was given another text offline', async () => {
    for (const at of [1500, 3000]) {
      remote = new MemoryRemote()
      const [pc, old, phone] = [device('pc'), device('old', app), device('phone')]
      await share(pc, old, phone)
      await pc.swap(B, 2000)
      await old.db.lessons.put(buildLesson({ title: 'a', text: C }, 'es', { id: 'a' }, at))
      await old.sync()
      await settleAll(pc, old, phone)
      expect((await old.lesson()).text).toBe(at > 2000 ? C : B)
      expect(await old.texts()).toEqual([B, C].sort())
    }
  })

  it('goes on after the older one was updated', async () => {
    const [pc, old] = [device('pc'), device('old', app)]
    await share(pc, old)
    await pc.swap(B, 2000)
    await settleAll(pc, old)
    const updated = device('updated')
    // The same data, which a new version now looks after.
    await updated.db.lessons.bulkAdd(await old.db.lessons.toArray())
    await updated.db.terms.bulkAdd(await old.db.terms.toArray())
    await updated.swap(C, 5000)
    await settleAll(pc, updated)
    expect(await pc.texts()).toEqual([C])
  })
})

it('ends the same for any mix of swaps, reading and syncing, and loses no text', async () => {
  let seed = 7
  const random = (n: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % n
  }
  for (let run = 0; run < 40; run++) {
    remote = new MemoryRemote()
    const all = [device('pc'), device('phone'), device('old', run % 2 ? before : v5)]
    await share(...all)
    const [pc, phone] = all as [Device, Device]
    /** Texts that nobody replaced on purpose. */
    const wanted = new Set([A])
    for (let step = 0; step < 14; step++) {
      const d = all[random(3)] as Device
      // Clocks that don't agree.
      const at = 2000 + step * 100 + random(500)
      const what = random(4)
      if (what === 0) {
        const by = random(2) ? pc : phone
        wanted.delete((await by.lesson()).text)
        const text = `Texto ${step}.`
        wanted.add(text)
        await by.swap(text, at)
      } else if (what === 1) await d.read(random(2), at)
      else await d.sync()
    }
    await settleAll(...all)
    expect(await pc.texts()).toEqual(expect.arrayContaining([...wanted]))
  }
}, 60_000)

describe('replaceContent', () => {
  const lesson = (text: string, change: Partial<Lesson> = {}) =>
    buildLesson({ title: 'a', text }, 'es', { id: 'a', ...change }, 1000)

  it('keeps the place, bookmarks and translations of an edited text', () => {
    const old = lesson(A, {
      position: 3,
      furthest: 4,
      bookmarks: [{ sentence: 4, at: 1 }],
      translations: ['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.'],
      videoSync: { on: true, at: 5 },
    })
    const text = `Cero. ${A.replace('Dos.', 'Doce.')}`
    expect(replaceContent(old, { text }, 'pc', 2000)).toMatchObject({
      id: 'a',
      position: 4,
      furthest: 5,
      bookmarks: [{ sentence: 5, at: 1 }],
      translations: ['', 'One.', '', 'Three.', 'Four.', 'Five.', 'Six.'],
      videoSync: { on: true, at: 5 },
    })
  })

  it('starts a different text from the beginning', () => {
    const old = lesson(A, { position: 3, furthest: 6, finishedAt: 9, cues: [{ start: 0, end: 1 }] })
    const next = replaceContent(old, { text: B }, 'pc', 2000)
    expect(next).toMatchObject({ position: 0, furthest: 0, finishedAt: 0 })
    expect(next.cues).toBeUndefined()
    expect(next.vocab).toContain('gato')
  })

  it('stays finished when only lines were divided', () => {
    const old = lesson(A, { position: 0, furthest: 6, finishedAt: 9 })
    const next = replaceContent(old, { text: A.replaceAll('. ', '.\n') }, 'pc', 2000)
    expect(next).toMatchObject({ furthest: 6, finishedAt: 9 })
    const long = lesson('Uno y dos y tres, cuatro.', { furthest: 1, finishedAt: 9 })
    const cut = replaceContent(long, { text: 'Uno y dos\ny tres, cuatro.' }, 'pc', 2000)
    expect(cut).toMatchObject({ furthest: 2, finishedAt: 9 })
  })

  it('counts nothing when the content stays the same', () => {
    const old = lesson(A)
    expect(replaceContent(old, { text: A }, 'pc', 2000).edition).toBeUndefined()
  })

  it('notices timing that an older version changed', () => {
    const next = replaceContent(lesson(A), { text: B, cues }, 'pc', 2000)
    const changed = { ...next, cues: [cues[0], { start: 1, end: 3 }] as typeof cues }
    expect(editionOf(changed)).toMatchObject({
      mark: markOf(changed),
      versions: { pc: 1, older: 1 },
    })
  })
})
