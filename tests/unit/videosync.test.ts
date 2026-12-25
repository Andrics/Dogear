// @vitest-environment node
// The database can't store the files that jsdom makes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppDatabase, type Lesson, type Video } from '../../src/db'
import { buildLesson } from '../../src/lib/lesson'
import { DropboxRemote } from '../../src/sync/dropbox'
import type { StoredVideo, VideoStore } from '../../src/sync/remote'
import { chooseVideoFor, syncVideos } from '../../src/sync/videos'

vi.hoisted(() => {
  Object.assign(globalThis, { window: { location: { protocol: 'http:' } } })
})

const MB = 1024 * 1024

/** Dropbox's behavior for large files, in memory. */
class MemoryStore implements VideoStore {
  files = new Map<string, { data: Blob; version: string; modified: number }>()
  uploads = new Map<string, Blob>()
  free: number | null = null
  sent = 0
  got = 0
  private count = 0
  /** Runs before each piece moves, and may throw to stand in for a lost connection. */
  hiccup: (moved: number) => Promise<void> | void = () => {}

  async videos() {
    return [...this.files].map(([path, { data, version, modified }]): StoredVideo => {
      const [, , lessonId = '', name = ''] = path.split('/')
      return { lessonId, name, path: path.toLowerCase(), size: data.size, version, modified }
    })
  }
  async remove(paths: string[]) {
    for (const key of this.files.keys()) {
      if (paths.some((p) => `${key.toLowerCase()}/`.startsWith(`${p}/`))) this.files.delete(key)
    }
  }
  async room() {
    return this.free
  }
  async begin() {
    const name = `upload${++this.count}`
    this.uploads.set(name, new Blob())
    return name
  }
  async append(upload: string, offset: number, data: Blob) {
    await this.hiccup(this.sent)
    const held = this.uploads.get(upload)
    if (!held) return null
    if (held.size !== offset) return held.size
    this.sent += data.size
    this.uploads.set(upload, new Blob([held, data]))
    return offset + data.size
  }
  async finish(upload: string, _offset: number, path: string) {
    const data = this.uploads.get(upload)
    if (!data) return null
    this.uploads.delete(upload)
    const version = `rev${++this.count}`
    this.files.set(path, { data, version, modified: Date.now() })
    return version
  }
  async *download(version: string, from: number) {
    const file = [...this.files.values()].find((f) => f.version === version)
    if (!file) throw new Error('missing')
    const bytes = new Uint8Array(await file.data.arrayBuffer())
    for (let at = from; at < bytes.length; at += MB) {
      await this.hiccup(this.got)
      const piece = bytes.slice(at, at + MB)
      this.got += piece.length
      yield piece
    }
  }
}

/** One device: its database, and the files that its person chose. */
class Device {
  static count = 0
  db = new AppDatabase(`videos-${Device.count++}`)
  files = new Map<string, Blob>()
  all = false
  active = true
  problems = new Map<string, string>()
  moves: string[] = []

  async sync() {
    await syncVideos({
      db: this.db,
      store,
      read: (video) => this.read(video),
      all: () => this.all,
      active: () => this.active,
      onStored: () => {},
      onTransfer: (t) => t && this.moves.push(t.way),
      onProblem: (id, problem) => void this.problems.set(id, problem),
      wait: async () => {},
    })
  }
  async read(video: Video) {
    const parts = await this.db.videoParts
      .where('copy')
      .equals(video.copy ?? '')
      .sortBy('n')
    const file = video.copy ? new Blob(parts.map((p) => p.data)) : this.files.get(video.name)
    if (!file) return 'gone' as const
    return {
      size: file.size,
      read: async (start: number, end: number) => file.slice(start, end),
    }
  }
  async choose(lessonId: string, name: string, file: Blob, chosenAt = Date.now()) {
    this.files.set(name, file)
    await this.db.videos.put({ lessonId, name, time: 0, chosenAt })
  }
  async bytes(lessonId: string) {
    const video = await this.db.videos.get(lessonId)
    const source = video && (await this.read(video))
    if (typeof source !== 'object') return null
    return new Uint8Array(await (await source.read(0, source.size)).arrayBuffer())
  }
  decide(lessonId: string, on: boolean | null) {
    return this.db.lessons.update(lessonId, { videoSync: { on, at: Date.now() } })
  }
}

const film = (size: number, seed = 1) =>
  new Blob([Uint8Array.from({ length: size }, (_, i) => (i * seed + (i >> 12)) % 251)])
const content = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())
const same = (a: Uint8Array | null, b: Uint8Array) => !!a && Buffer.compare(a, b) === 0

let store: MemoryStore
let pc: Device
let phone: Device
beforeEach(async () => {
  store = new MemoryStore()
  pc = new Device()
  phone = new Device()
  const lesson: Lesson = buildLesson({ title: 'a', text: 'Hola.' }, 'es', { id: 'a' }, 1000)
  await pc.db.lessons.add(lesson)
  await phone.db.lessons.add(lesson)
})
afterEach(async () => {
  await pc.db.delete()
  await phone.db.delete()
})

describe('syncVideos', () => {
  it('sends nothing until it is turned on', async () => {
    await pc.choose('a', 'one.mp4', film(1000))
    await pc.sync()
    expect(store.files.size).toBe(0)
  })

  it('brings a video of several parts to the other device, and then rests', async () => {
    const file = film(19 * MB + 7)
    await pc.choose('a', '猫: el "gato".mp4', file)
    pc.all = phone.all = true
    await pc.sync()
    expect([...store.files.keys()]).toEqual(['/videos/a/猫_ el _gato_.mp4'])
    await phone.sync()
    expect(same(await phone.bytes('a'), await content(file))).toBe(true)
    const { sent, got } = store
    await pc.sync()
    await phone.sync()
    expect([store.sent, store.got]).toEqual([sent, got])
  })

  it('follows the choice for one lesson before the setting', async () => {
    await pc.choose('a', 'one.mp4', film(1000))
    await pc.decide('a', true)
    await pc.sync()
    expect(store.files.size).toBe(1)

    pc.all = phone.all = true
    await phone.sync()
    await pc.decide('a', false)
    await phone.decide('a', false)
    await pc.sync()
    await phone.sync()
    expect(store.files.size).toBe(0)
    expect(await phone.bytes('a')).toHaveLength(1000)

    await pc.decide('a', null)
    await phone.decide('a', null)
    await pc.sync()
    const { got } = store
    await phone.sync()
    expect(store.files.size).toBe(1)
    // Looked at to see that it's the same one, which would be a small part of a real video.
    expect(store.got - got).toBe(1000)
  })

  it('leaves videos in Dropbox when only this device stops', async () => {
    await pc.choose('a', 'one.mp4', film(1000))
    pc.all = true
    await pc.sync()
    pc.all = false
    await pc.sync()
    await phone.sync()
    expect(store.files.size).toBe(1)
    expect(await phone.db.videos.count()).toBe(0)
  })

  it('goes on where it was after a lost connection, in both directions', async () => {
    const file = film(20 * MB)
    await pc.choose('a', 'one.mp4', file)
    pc.all = phone.all = true
    store.hiccup = (moved) => {
      if (moved >= 8 * MB) throw new Error('offline')
    }
    await expect(pc.sync()).rejects.toThrow('offline')
    store.hiccup = () => {}
    await pc.sync()
    expect(store.sent).toBe(20 * MB)

    store.hiccup = (moved) => {
      if (moved >= 10 * MB) throw new Error('offline')
    }
    await expect(phone.sync()).rejects.toThrow('offline')
    expect(await phone.db.videos.count()).toBe(0)
    store.hiccup = () => {}
    await phone.sync()
    expect(same(await phone.bytes('a'), await content(file))).toBe(true)
    // The first part wasn't fetched again.
    expect(store.got).toBe(22 * MB)
  })

  it('starts over when Dropbox forgot an unfinished upload', async () => {
    const file = film(10 * MB)
    await pc.choose('a', 'one.mp4', file)
    pc.all = true
    store.hiccup = (moved) => {
      if (moved > 0) throw new Error('offline')
    }
    await expect(pc.sync()).rejects.toThrow('offline')
    store.hiccup = () => {}
    store.uploads.clear()
    await pc.sync()
    expect((await store.videos())[0]?.size).toBe(10 * MB)
  })

  it('stops halfway when the person turns it off, and keeps no pieces', async () => {
    await pc.choose('a', 'one.mp4', film(20 * MB))
    pc.all = true
    await pc.sync()
    await phone.decide('a', true)
    store.hiccup = async (moved) => {
      if (moved === 9 * MB) await phone.decide('a', null)
    }
    await phone.sync()
    store.hiccup = () => {}
    expect(await phone.db.videos.count()).toBe(0)
    await phone.sync()
    expect(await phone.db.videoParts.count()).toBe(0)
  })

  it('says when Dropbox has no room, and goes on with the next video', async () => {
    const other = buildLesson({ title: 'b', text: 'Hola.' }, 'es', { id: 'b' }, 1000)
    await pc.db.lessons.add(other)
    await pc.choose('a', 'big.mp4', film(3 * MB))
    await pc.choose('b', 'small.mp4', film(1000))
    pc.all = true
    store.free = MB
    await pc.sync()
    expect(pc.problems.get('a')).toMatch(/1 MB left, and big.mp4 needs 3.1 MB/)
    expect((await store.videos()).map((v) => v.name)).toEqual(['small.mp4'])
  })

  it('says when a file was moved, and fetches it if Dropbox has it', async () => {
    await pc.choose('a', 'one.mp4', film(1000))
    pc.files.clear()
    pc.all = phone.all = true
    await pc.sync()
    expect(pc.problems.get('a')).toMatch(/can't be found/)

    await phone.choose('a', 'one.mp4', film(1000))
    await phone.sync()
    await pc.sync()
    expect(pc.problems.get('a')).toBe('')
    expect(await pc.bytes('a')).toHaveLength(1000)
  })

  it('passes on a replaced video and drops the old one', async () => {
    await pc.choose('a', 'one.mp4', film(1000))
    pc.all = phone.all = true
    await pc.sync()
    await phone.sync()
    await pc.choose('a', 'two.mp4', film(2000), Date.now() + 5000)
    await pc.sync()
    expect((await store.videos()).map((v) => v.name)).toEqual(['two.mp4'])
    await phone.sync()
    expect(await phone.bytes('a')).toHaveLength(2000)
    expect(await phone.db.videoParts.count()).toBe(1)
  })

  it('leaves another file alone that was chosen here before', async () => {
    await phone.choose('a', 'smaller.mp4', film(500), 1000)
    await pc.choose('a', 'one.mp4', film(1000))
    pc.all = phone.all = true
    await pc.sync()
    await phone.sync()
    expect(await phone.bytes('a')).toHaveLength(500)
    expect((await store.videos()).map((v) => v.name)).toEqual(['one.mp4'])
  })

  /** What the app does when a lesson gets another video. */
  const replace = async (on: Device, name: string, file: Blob, chosenAt = Date.now()) => {
    const before = await on.db.videos.get('a')
    await on.choose('a', name, file, chosenAt)
    await on.db.videos.update('a', { replaces: before?.synced ?? before?.replaces })
  }
  /** Both devices with the same video, and then each with a different one in its place. */
  const clash = async () => {
    await pc.choose('a', 'one.mp4', film(1000))
    pc.all = phone.all = true
    await pc.sync()
    await phone.sync()
    await replace(pc, 'pc.mp4', film(2000, 2))
    // Chosen later than anything in Dropbox, going by a clock that is wrong.
    await replace(phone, 'phone.mp4', film(2000, 3), Date.now() + 1e6)
    await pc.sync()
    await phone.sync()
    expect(phone.problems.get('a')).toMatch(/different video/)
    expect(same(await phone.bytes('a'), await content(film(2000, 3)))).toBe(true)
    expect((await store.videos()).map((v) => v.name)).toEqual(['pc.mp4'])
  }

  it('replaces a video even when the clock here is behind', async () => {
    await pc.choose('a', 'one.mp4', film(1000))
    pc.all = phone.all = true
    await pc.sync()
    await replace(pc, 'two.mp4', film(2000), 5)
    await pc.sync()
    await phone.sync()
    expect(await phone.bytes('a')).toHaveLength(2000)
  })

  it('tells two videos of the same size apart', async () => {
    await pc.choose('a', 'one.mp4', film(3 * MB))
    pc.all = phone.all = true
    await pc.sync()
    await replace(pc, 'two.mp4', film(3 * MB, 2))
    await pc.sync()
    await phone.sync()
    expect(same(await phone.bytes('a'), await content(film(3 * MB, 2)))).toBe(true)
    // Choosing the very same file again sends nothing.
    const { sent } = store
    await replace(pc, 'moved.mp4', film(3 * MB, 2))
    await pc.sync()
    expect(store.sent).toBe(sent)
  })

  it('asks when both devices replaced the video, and sends the one from here', async () => {
    await clash()
    await chooseVideoFor(phone.db, 'a', 'mine')
    await phone.sync()
    await pc.sync()
    expect(phone.problems.get('a')).toBe('')
    expect(same(await pc.bytes('a'), await content(film(2000, 3)))).toBe(true)
  })

  it('asks when both devices replaced the video, and takes the other one', async () => {
    await clash()
    await chooseVideoFor(phone.db, 'a', 'theirs')
    await phone.sync()
    await pc.sync()
    expect(phone.problems.get('a')).toBe('')
    expect(same(await phone.bytes('a'), await content(film(2000, 2)))).toBe(true)
    expect(await phone.db.videos.get('a')).not.toHaveProperty('clash')
  })

  it('does not overwrite a video that arrived while this one was being sent', async () => {
    pc.all = phone.all = true
    await pc.choose('a', 'pc.mp4', film(3 * MB, 2))
    await phone.choose('a', 'phone.mp4', film(1000, 3))
    store.hiccup = async () => {
      store.hiccup = () => {}
      await phone.sync()
    }
    await pc.sync()
    expect((await store.videos()).map((v) => v.name)).toEqual(['phone.mp4'])
    expect(pc.problems.get('a')).toMatch(/different video/)
    expect(await pc.bytes('a')).toHaveLength(3 * MB)
  })

  it('keeps the old video in Dropbox until the new one is all there', async () => {
    await pc.choose('a', 'one.mp4', film(1000))
    pc.all = phone.all = true
    await pc.sync()
    await replace(pc, 'two.mp4', film(20 * MB))
    store.hiccup = (moved) => {
      if (moved > 8 * MB) throw new Error('offline')
    }
    await expect(pc.sync()).rejects.toThrow('offline')
    store.hiccup = () => {}
    await phone.sync()
    expect(await phone.bytes('a')).toHaveLength(1000)
    await pc.sync()
    await phone.sync()
    expect(await phone.bytes('a')).toHaveLength(20 * MB)
  })

  it('clears up after a replacement that was interrupted at the very end', async () => {
    await pc.choose('a', 'one.mp4', film(1000))
    pc.all = phone.all = true
    await pc.sync()
    for (const file of store.files.values()) file.modified -= 5000
    await replace(pc, 'two.mp4', film(2000))
    const broken = vi.spyOn(store, 'remove').mockRejectedValue(new Error('offline'))
    await expect(pc.sync()).rejects.toThrow('offline')
    broken.mockRestore()
    expect(store.files.size).toBe(2)
    await pc.sync()
    expect((await store.videos()).map((v) => v.name)).toEqual(['two.mp4'])
  })

  it('removes the video of a deleted lesson, but not of one that has not arrived', async () => {
    await pc.choose('a', 'one.mp4', film(1000))
    pc.all = true
    await pc.sync()
    await phone.db.lessons.clear()
    await phone.sync()
    expect(store.files.size).toBe(1)
    await phone.db.tombstones.add({ id: 'lesson:a', at: 2000 })
    await phone.sync()
    expect(store.files.size).toBe(0)
  })
})

describe('Dropbox', () => {
  const dropbox = (answer: (url: string, headers: Headers) => Response) =>
    new DropboxRemote('key', 'r', async (url, init) =>
      String(url).endsWith('/oauth2/token')
        ? Response.json({ access_token: 'a', expires_in: 14400 })
        : answer(String(url), new Headers(init?.headers)),
    )
  const collect = async (pieces: AsyncIterable<Uint8Array>) => {
    const all: number[] = []
    for await (const piece of pieces) all.push(...piece)
    return all
  }

  it('sends names with any characters', async () => {
    let args = ''
    const remote = dropbox((_, headers) => {
      args = headers.get('Dropbox-API-Arg') ?? ''
      return Response.json({ rev: '1' })
    })
    await remote.finish('u', 1, '/videos/a/猫.mp4')
    expect(args).toMatch(/^[\x20-\x7e]+$/)
    expect(JSON.parse(args).commit.path).toBe('/videos/a/猫.mp4')
  })

  it('continues from what has arrived, and notices a forgotten upload', async () => {
    const error = (body: unknown) => dropbox(() => Response.json(body, { status: 409 }))
    const wrong = error({ error: { '.tag': 'incorrect_offset', correct_offset: 5 } })
    expect(await wrong.append('u', 1, new Blob(['x']))).toBe(5)
    const gone = error({ error: { '.tag': 'not_found' }, error_summary: 'not_found/' })
    expect(await gone.append('u', 1, new Blob(['x']))).toBeNull()
    const late = error({ error_summary: 'lookup_failed/not_found/' })
    expect(await late.finish('u', 1, '/x')).toBeNull()
  })

  it('downloads from the middle, even if the server sends everything', async () => {
    const part = dropbox((_, headers) => {
      expect(headers.get('Range')).toBe('bytes=2-')
      return new Response(new Uint8Array([3, 4]), { status: 206 })
    })
    expect(await collect(part.download('1', 2))).toEqual([3, 4])
    const whole = dropbox(() => new Response(new Uint8Array([1, 2, 3, 4])))
    expect(await collect(whole.download('1', 2))).toEqual([3, 4])
  })

  it('does not mistake missing permission to see the room for a lost connection', async () => {
    expect(await dropbox(() => Response.json({}, { status: 401 })).room()).toBeNull()
  })
})
