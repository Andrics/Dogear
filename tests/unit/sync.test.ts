import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppDatabase, type Lesson } from '../../src/db'
import { createBackup } from '../../src/lib/backup'
import { buildLesson } from '../../src/lib/lesson'
import { newSentence } from '../../src/lib/sentences'
import { newTerm, review, type Term } from '../../src/lib/terms'
import { authorizeUrl, DropboxRemote, redeemCode } from '../../src/sync/dropbox'
import { cleanUp, syncOnce } from '../../src/sync/engine'
import { DisconnectedError, type Remote } from '../../src/sync/remote'

/** Keeps files in memory and refuses stale writes, like the real thing. */
class MemoryRemote implements Remote {
  files = new Map<string, { data: Uint8Array; version: string; modified: number }>()
  writes = 0
  /** Runs just before the next write of the state, to stand in for another device. */
  interrupt: (() => Promise<unknown>) | null = null

  async version(path: string) {
    return this.files.get(path)?.version ?? null
  }
  async read(path: string) {
    return this.files.get(path) ?? null
  }
  async put(path: string, data: Uint8Array) {
    this.files.set(path, { data, version: String(++this.writes), modified: Date.now() })
  }
  async replace(path: string, data: Uint8Array, version: string | null) {
    const interrupt = this.interrupt
    this.interrupt = null
    await interrupt?.()
    if ((await this.version(path)) !== version) return null
    await this.put(path, data)
    return this.version(path)
  }
  async list(folder: string) {
    return [...this.files]
      .filter(([path]) => path.startsWith(`${folder}/`))
      .map(([path, { modified }]) => ({ path, modified }))
  }
  async remove(paths: string[]) {
    for (const path of paths) this.files.delete(path)
  }
}

let remote: MemoryRemote
let pc: AppDatabase
let phone: AppDatabase
let n = 0
beforeEach(() => {
  remote = new MemoryRemote()
  pc = new AppDatabase(`sync-${n++}`)
  phone = new AppDatabase(`sync-${n++}`)
})
afterEach(async () => {
  await pc.delete()
  await phone.delete()
})

const term = (word: string, change: Partial<Term> = {}) =>
  newTerm({ lang: 'es', text: word, parts: [word], ...change }, 1000)
const lesson = (id: string, text: string, change: Partial<Lesson> = {}) =>
  buildLesson({ title: id, text }, 'es', { id, ...change }, 1000)
const state = async (db: AppDatabase) => {
  const { exportedAt: _, ...rest } = await createBackup(db)
  return rest
}
const expectSame = async () => expect(await state(phone)).toEqual(await state(pc))

describe('syncOnce', () => {
  it('brings words, lessons and activity to a new device', async () => {
    await pc.terms.add(term('casa', { status: 3 }))
    await pc.lessons.add(
      buildLesson(
        {
          title: 'a',
          text: 'Hola.\nAdiós.',
          cues: [
            { start: 0, end: 1 },
            { start: 1, end: 2 },
          ],
        },
        'es',
        {},
        1000,
      ),
    )
    await syncOnce(pc, remote)
    expect((await syncOnce(phone, remote)).received).toBe(true)
    await expectSame()
  })

  it('keeps sentences and reviews when a device with an older version syncs in between', async () => {
    const sentence = newSentence({ lang: 'es', text: 'La casa.', meaning: 'The house.' }, 1000)
    const word = review(term('casa'), 'good', 2000)
    await pc.sentences.add(sentence)
    await pc.terms.add(word)
    await syncOnce(pc, remote)

    // An older version writes back only the parts of the state it knows.
    const file = remote.files.get('/state.json.gz')
    const { sentences, ...known } = JSON.parse(strFromU8(gunzipSync(file?.data as Uint8Array)))
    expect(sentences).toEqual([sentence])
    known.terms.push(term('mar'))
    await remote.put('/state.json.gz', gzipSync(strToU8(JSON.stringify(known))))

    await syncOnce(phone, remote)
    expect(await phone.sentences.count()).toBe(0)
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await expectSame()
    expect(await phone.sentences.toArray()).toEqual([sentence])
    expect(await phone.terms.get('es|casa')).toEqual(word)
    expect(await pc.terms.count()).toBe(2)
    const { writes } = remote
    await syncOnce(pc, remote)
    expect(remote.writes).toBe(writes)
  })

  it('writes nothing when nothing changed', async () => {
    await pc.terms.add(term('casa'))
    await pc.lessons.add(lesson('a', 'Hola.'))
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    const { writes } = remote
    expect((await syncOnce(pc, remote)).received).toBe(false)
    expect((await syncOnce(phone, remote)).received).toBe(false)
    expect(remote.writes).toBe(writes)
  })

  it('keeps both changes when two devices write at the same moment', async () => {
    await pc.terms.add(term('casa'))
    await phone.terms.add(term('mar'))
    remote.interrupt = () => syncOnce(phone, remote)
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await expectSame()
    expect(await pc.terms.count()).toBe(2)
  })

  it('keeps the furthest place in a lesson, even if it was only opened elsewhere later', async () => {
    await pc.lessons.add(lesson('a', 'Uno. Dos. Tres.'))
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await pc.lessons.update('a', { position: 2, furthest: 2, updatedAt: 2000 })
    await phone.lessons.update('a', { openedAt: 3000 })
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await syncOnce(pc, remote)
    await expectSame()
    expect(await phone.lessons.get('a')).toMatchObject({ position: 2, furthest: 2, openedAt: 3000 })
  })

  it('keeps the choice to sync a video when the lesson was read elsewhere later', async () => {
    await pc.lessons.add(lesson('a', 'Uno. Dos.'))
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await pc.lessons.update('a', { videoSync: { on: true, at: 2000 } })
    await phone.lessons.update('a', { position: 1, furthest: 1, updatedAt: 3000 })
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await syncOnce(pc, remote)
    await expectSame()
    expect(await pc.lessons.get('a')).toMatchObject({ furthest: 1, videoSync: { on: true } })
  })

  it('keeps bookmarks from both devices, and removed ones stay away', async () => {
    const marks = async (db: AppDatabase) =>
      (await db.lessons.get('a'))?.bookmarks?.filter((b) => !b.removed).map((b) => b.sentence)
    await pc.lessons.add(lesson('a', 'Uno. Dos. Tres.'))
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await pc.lessons.update('a', { bookmarks: [{ sentence: 0, at: 2000 }], updatedAt: 2000 })
    await phone.lessons.update('a', { bookmarks: [{ sentence: 2, at: 3000 }], updatedAt: 3000 })
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await syncOnce(pc, remote)
    await expectSame()
    expect(await marks(pc)).toEqual([0, 2])
    await pc.lessons.update('a', {
      bookmarks: [
        { sentence: 0, at: 4000, removed: true },
        { sentence: 2, at: 3000 },
      ],
      updatedAt: 4000,
    })
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await expectSame()
    expect(await marks(phone)).toEqual([2])
  })

  it('passes on an edited text', async () => {
    await pc.lessons.add(lesson('a', 'Uno.'))
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await phone.lessons.put(lesson('a', 'Dos.', { updatedAt: 2000 }))
    await syncOnce(phone, remote)
    await syncOnce(pc, remote)
    expect(await pc.lessons.get('a')).toMatchObject({ text: 'Dos.', vocab: ['dos'] })
  })

  it('deletes on every device and does not bring anything back', async () => {
    await pc.lessons.add(lesson('a', 'Uno.'))
    await pc.terms.add(term('casa'))
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    await phone.lessons.delete('a')
    await phone.terms.delete('es|casa')
    await phone.tombstones.bulkAdd([
      { id: 'lesson:a', at: 2000 },
      { id: 'term:es|casa', at: 2000 },
    ])
    await syncOnce(phone, remote)
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    expect(await pc.lessons.count()).toBe(0)
    expect(await pc.terms.count()).toBe(0)
    await expectSame()
  })

  it('settles when both devices already had the same starter lesson', async () => {
    await pc.lessons.add(lesson('starter', 'Uno.', { updatedAt: 1, createdAt: 10 }))
    await phone.lessons.add(lesson('starter', 'Uno.', { updatedAt: 1, createdAt: 20 }))
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    const { writes } = remote
    await syncOnce(pc, remote)
    await syncOnce(phone, remote)
    expect(remote.writes).toBe(writes)
    await expectSame()
  })

  it('changes nothing here when the synced copy is damaged', async () => {
    await phone.terms.add(term('mar'))
    await remote.put('/state.json.gz', new Uint8Array([1, 2, 3]))
    await expect(syncOnce(phone, remote)).rejects.toThrow(/damaged/)
    expect(await phone.terms.count()).toBe(1)
    expect(remote.writes).toBe(1)
  })

  it('does not lose a lesson whose text has not arrived yet', async () => {
    await pc.lessons.add(lesson('a', 'Uno.'))
    await syncOnce(pc, remote)
    const [path, file] = [...remote.files].find(([p]) => p.startsWith('/texts/')) ?? []
    remote.files.delete(path as string)
    await phone.terms.add(term('mar'))
    await syncOnce(phone, remote)
    expect(await phone.lessons.count()).toBe(0)
    remote.files.set(path as string, file as never)
    await syncOnce(phone, remote)
    expect(await phone.lessons.count()).toBe(1)
  })
})

describe('cleanUp', () => {
  it('removes only old texts that no lesson uses', async () => {
    await pc.lessons.bulkAdd([lesson('a', 'Uno.'), lesson('b', 'Dos.')])
    await syncOnce(pc, remote)
    await pc.lessons.delete('a')
    await pc.tombstones.add({ id: 'lesson:a', at: 2000 })
    await syncOnce(pc, remote)
    await cleanUp(remote)
    expect(await remote.list('/texts')).toHaveLength(2)
    await cleanUp(remote, Date.now() + 40 * 86_400_000)
    expect(await remote.list('/texts')).toHaveLength(1)
    await syncOnce(phone, remote)
    expect(await phone.lessons.toCollection().primaryKeys()).toEqual(['b'])
  })
})

describe('Dropbox', () => {
  const answer = (body: unknown, status = 200, headers = {}) =>
    new Response(JSON.stringify(body), { status, headers })
  const signedIn = (rest: (url: string, init: RequestInit) => Response) =>
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).endsWith('/oauth2/token')
        ? answer({ access_token: 'short', expires_in: 14400 })
        : rest(String(url), init as RequestInit),
    )

  it('asks for the sign-in with the challenge that fits the secret', async () => {
    // The example from RFC 7636, appendix B.
    const url = new URL(await authorizeUrl('key', 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'))
    expect(url.searchParams.get('code_challenge')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    )
    expect(url.searchParams.get('token_access_type')).toBe('offline')
  })

  it('explains a code that is not accepted', async () => {
    const get = async () => answer({ error: 'invalid_grant' }, 400)
    await expect(redeemCode('key', 'v', 'bad', get)).rejects.toThrow(/didn't accept/)
  })

  it('tells a missing file from a failure', async () => {
    const missing = signedIn(() => answer({ error_summary: 'path/not_found/..' }, 409))
    expect(await new DropboxRemote('key', 'r', missing).read('/x')).toBeNull()
    const broken = signedIn(() => answer({}, 500))
    await expect(new DropboxRemote('key', 'r', broken).read('/x')).rejects.toThrow(/later/)
  })

  it('reports a write that came too late', async () => {
    const get = signedIn(() => answer({ error_summary: 'path/conflict/file/.' }, 409))
    const dropbox = new DropboxRemote('key', 'r', get)
    expect(await dropbox.replace('/x', new Uint8Array([1]), 'old')).toBeNull()
    const headers = new Headers(get.mock.calls.at(-1)?.[1]?.headers)
    const args = JSON.parse(headers.get('Dropbox-API-Arg') ?? '')
    expect(args.mode).toEqual({ '.tag': 'update', update: 'old' })
  })

  it('renews the token once when it is turned down', async () => {
    let calls = 0
    const get = signedIn(() => (++calls === 1 ? answer({}, 401) : answer({ rev: '5' })))
    expect(await new DropboxRemote('key', 'r', get).version('/x')).toBe('5')
  })

  it('notices when the person ended the connection', async () => {
    const get = async () => answer({ error: 'invalid_grant' }, 400)
    await expect(new DropboxRemote('key', 'r', get).version('/x')).rejects.toThrow(
      DisconnectedError,
    )
  })
})
