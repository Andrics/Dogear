import { afterEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../../src/db'
import { createBackup, mergeBackup, parseBackup } from '../../src/lib/backup'
import { buildLesson } from '../../src/lib/lesson'
import { newSentence } from '../../src/lib/sentences'
import { newTerm, review, type Term } from '../../src/lib/terms'

const opened: AppDatabase[] = []
let n = 0
function device() {
  const db = new AppDatabase(`test-${n++}`)
  opened.push(db)
  return db
}
afterEach(async () => {
  for (const db of opened.splice(0)) await db.delete()
})

const term = (word: string, change: Partial<Term> = {}) =>
  newTerm({ lang: 'es', text: word, parts: [word], ...change }, 1000)
const copy = async (from: AppDatabase, to: AppDatabase) =>
  mergeBackup(to, parseBackup(JSON.stringify(await createBackup(from))))
const state = async (db: AppDatabase) => {
  const { exportedAt: _, ...rest } = await createBackup(db)
  return rest
}

describe('mergeBackup', () => {
  it('ends the same on both devices, whichever goes first', async () => {
    const [pc, phone] = [device(), device()]
    await pc.lessons.add(buildLesson({ title: 'a', text: 'Hola.' }, 'es', { id: 'a' }, 1))
    await pc.terms.bulkAdd([term('casa', { status: 1, updatedAt: 1 }), term('sol')])
    await phone.terms.bulkAdd([term('casa', { status: 4, updatedAt: 2 }), term('mar')])

    await copy(pc, phone)
    await copy(phone, pc)

    expect(await state(pc)).toEqual(await state(phone))
    expect((await pc.terms.get('es|casa'))?.status).toBe(4)
    expect(await pc.terms.count()).toBe(3)
  })

  it('moves saved sentences, and deletes one without touching a word written the same', async () => {
    const [pc, phone] = [device(), device()]
    const hola = newSentence({ lang: 'es', text: 'Hola', meaning: 'Hello' }, 1000)
    await pc.sentences.add(hola)
    await pc.terms.add(term('hola'))
    expect(await copy(pc, phone)).toMatchObject({ terms: 1, sentences: 1, changed: true })
    expect(await phone.sentences.toArray()).toEqual([hola])
    expect(await copy(pc, phone)).toMatchObject({ sentences: 0, changed: false })

    await phone.sentences.delete(hola.id)
    await phone.tombstones.add({ id: `sentence:${hola.id}`, at: 2000 })
    await copy(phone, pc)
    expect(await pc.sentences.count()).toBe(0)
    expect(await pc.terms.count()).toBe(1)
  })

  it('does nothing the second time', async () => {
    const [pc, phone] = [device(), device()]
    await pc.terms.add(term('casa'))
    expect(await copy(pc, phone)).toMatchObject({ lessons: 0, terms: 1, changed: true })
    expect(await copy(pc, phone)).toMatchObject({ lessons: 0, terms: 0, changed: false })
  })

  it('does not bring back what was deleted, unless it changed since', async () => {
    const [pc, phone] = [device(), device()]
    await pc.terms.bulkAdd([term('casa', { updatedAt: 5 }), term('sol', { updatedAt: 20 })])
    await phone.tombstones.bulkAdd([
      { id: 'term:es|casa', at: 10 },
      { id: 'term:es|sol', at: 10 },
    ])
    await copy(pc, phone)
    expect(await phone.terms.toCollection().primaryKeys()).toEqual(['es|sol'])
    await copy(phone, pc)
    expect(await pc.terms.toCollection().primaryKeys()).toEqual(['es|sol'])
  })

  it('adds up reading from two devices without counting it twice', async () => {
    const [pc, phone] = [device(), device()]
    const day = (id: string, read: number, updatedAt: number) => ({
      id: `es|2026-01-01|${id}`,
      lang: 'es',
      date: '2026-01-01',
      device: id,
      read,
      saved: 0,
      known: 0,
      reviewed: 0,
      updatedAt,
    })
    await pc.activity.add(day('pc', 10, 1))
    await phone.activity.add(day('phone', 7, 1))
    await copy(pc, phone)
    await pc.activity.put(day('pc', 15, 2))
    await copy(pc, phone)
    const total = (await phone.activity.toArray()).reduce((sum, a) => sum + a.read, 0)
    expect(total).toBe(22)
  })
})

describe('parseBackup', () => {
  it('refuses files that are not backups', () => {
    expect(() => parseBackup('nope')).toThrow(/isn't a Dogear backup/)
    expect(() => parseBackup('null')).toThrow(/isn't a Dogear backup/)
    expect(() => parseBackup('{"app":"other"}')).toThrow(/isn't a Dogear backup/)
    expect(() => parseBackup('{"app":"dogear","version":2}')).toThrow(/newer version/)
  })

  it('refuses damaged data instead of importing half of it', () => {
    const base = { app: 'dogear', version: 1, lessons: [], terms: [], activity: [], tombstones: [] }
    expect(() => parseBackup(JSON.stringify({ ...base, terms: [{ id: 'x' }] }))).toThrow(/damaged/)
    const wrongId = { ...term('casa'), id: 'es|perro' }
    expect(() => parseBackup(JSON.stringify({ ...base, terms: [wrongId] }))).toThrow(/damaged/)
    expect(parseBackup(JSON.stringify({ ...base, terms: [term('casa')] })).terms).toHaveLength(1)
  })

  it('takes files from before sentences could be saved, and refuses damaged sentences', () => {
    const old = { app: 'dogear', version: 1, lessons: [], terms: [], activity: [], tombstones: [] }
    expect(parseBackup(JSON.stringify(old)).sentences).toEqual([])
    const good = newSentence({ lang: 'es', text: 'Hola.', meaning: '' }, 1000)
    const file = (s: object) => JSON.stringify({ ...old, sentences: [s] })
    expect(parseBackup(file(good)).sentences).toEqual([good])
    expect(() => parseBackup(file({ ...good, id: 'es|hola' }))).toThrow(/damaged/)
    expect(() => parseBackup(file({ ...good, due: null }))).toThrow(/damaged/)
  })

  it('keeps what reviews know about a word, and refuses it when damaged', () => {
    const file = (t: object) =>
      JSON.stringify({
        app: 'dogear',
        version: 1,
        lessons: [],
        terms: [t],
        activity: [],
        tombstones: [],
      })
    const reviewed = review(term('casa'), 'good', 5000)
    expect(parseBackup(file(reviewed)).terms).toEqual([reviewed])
    for (const memory of [null, {}, { ...reviewed.memory, stability: 0 }]) {
      expect(() => parseBackup(file({ ...reviewed, memory }))).toThrow(/damaged/)
    }
  })

  it('takes activity with and without time, but not with damaged time', () => {
    const day = {
      id: 'es|2026-01-01|pc',
      lang: 'es',
      date: '2026-01-01',
      device: 'pc',
      read: 1,
      saved: 0,
      known: 0,
      reviewed: 0,
      updatedAt: 1,
    }
    const file = (activity: object) =>
      JSON.stringify({
        app: 'dogear',
        version: 1,
        lessons: [],
        terms: [],
        activity: [activity],
        tombstones: [],
      })
    expect(parseBackup(file(day)).activity).toEqual([day])
    const timed = { ...day, time: { listening: 60 } }
    expect(parseBackup(file(timed)).activity).toEqual([timed])
    expect(() => parseBackup(file({ ...day, time: { listening: 'x' } }))).toThrow(/damaged/)
    expect(() => parseBackup(file({ ...day, time: null }))).toThrow(/damaged/)
  })
})
