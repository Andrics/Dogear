// @vitest-environment node
// The database can't store the files that jsdom makes.
import { gunzipSync, strFromU8 } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../../src/db'
import { createBackup, mergeBackup, parseBackup } from '../../src/lib/backup'
import { buildLesson } from '../../src/lib/lesson'
import {
  cropOf,
  framingOf,
  hashOfFile,
  jpeg,
  mergePictures,
  type Picture,
  ratioOf,
  readPictures,
  SHAPES,
  savePictures,
  storedSize,
} from '../../src/lib/pictures'
import { newTerm } from '../../src/lib/terms'
import { syncOnce } from '../../src/sync/engine'
import { cleanUpPictures, syncPictures } from '../../src/sync/pictures'
import { MemoryRemote } from './memoryremote'

let remote: MemoryRemote
let pc: AppDatabase
let phone: AppDatabase
let n = 0
beforeEach(() => {
  remote = new MemoryRemote()
  pc = new AppDatabase(`pictures-${n++}`)
  phone = new AppDatabase(`pictures-${n++}`)
})
afterEach(async () => {
  await pc.delete()
  await phone.delete()
})

const lesson = (id: string, text = 'Uno. Dos.') => buildLesson({ title: id, text }, 'es', { id }, 1)
const bytes = (content: number) => new Uint8Array([0xff, 0xd8, content])
async function picture(lessonId: string, content: number, at: number, x = 0): Promise<Picture> {
  const image = {
    hash: await hashOfFile(bytes(content)),
    width: 800,
    height: 600,
    shape: 'square',
    crop: { x, y: 0, w: 0.75, h: 1 },
  }
  return { lessonId, at, image, data: jpeg(bytes(content)) }
}
const removed = (lessonId: string, at: number): Picture => ({ lessonId, at, image: null })

/** An older version syncs lessons and words with the same code, and knows nothing of pictures. */
const syncOld = (db: AppDatabase) => syncOnce(db, remote)
async function sync(db: AppDatabase) {
  await syncOnce(db, remote)
  return syncPictures(db, remote)
}
const infos = async (db: AppDatabase) =>
  (await db.pictures.toArray()).map(({ data: _, ...info }) => info)
const contentOf = async (db: AppDatabase, id: string) => {
  const data = (await db.pictures.get(id))?.data
  return data && new Uint8Array(await data.arrayBuffer())[2]
}
const files = () => [...remote.files.keys()].filter((path) => path.startsWith('/pictures/'))

describe('framing', () => {
  const sizes = [
    { width: 800, height: 600 },
    { width: 300, height: 1200 },
    { width: 1600, height: 200 },
  ]

  it('gives every shape its ratio and never leaves the picture', () => {
    for (const size of sizes) {
      for (const { id, ratio } of SHAPES) {
        for (const [zoom, x, y] of [
          [1, 0.5, 0.5],
          [2.5, -3, 7],
          [99, 1, 0],
        ] as const) {
          const crop = cropOf(size, { shape: id, zoom, x, y })
          expect(ratioOf({ ...size, crop })).toBeCloseTo(ratio ?? size.width / size.height)
          expect(Math.min(crop.x, crop.y)).toBeGreaterThanOrEqual(0)
          expect(crop.x + crop.w).toBeLessThanOrEqual(1 + 1e-9)
          expect(crop.y + crop.h).toBeLessThanOrEqual(1 + 1e-9)
        }
      }
    }
  })

  it('shows all of a picture when the whole of it is wanted', () => {
    const crop = cropOf(sizes[2] as never, { shape: 'whole', zoom: 3, x: 0, y: 0 })
    expect(crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  it('comes back the way it was left', () => {
    const size = { width: 800, height: 600 }
    const framing = { shape: 'wide' as const, zoom: 2, x: 0.6, y: 0.4 }
    const image = { ...size, hash: '', shape: 'wide', crop: cropOf(size, framing) }
    const again = framingOf(image)
    expect(again.zoom).toBeCloseTo(2)
    expect(again.x).toBeCloseTo(0.6)
    expect(again.y).toBeCloseTo(0.4)
  })

  it('makes large pictures small, and leaves small ones alone', () => {
    expect(storedSize({ width: 4000, height: 3000 })).toEqual({ width: 853, height: 640 })
    expect(storedSize({ width: 9000, height: 900 })).toEqual({ width: 1600, height: 160 })
    expect(storedSize({ width: 300, height: 200 })).toEqual({ width: 300, height: 200 })
  })
})

describe('syncPictures', () => {
  beforeEach(async () => {
    await pc.lessons.bulkAdd([lesson('a'), lesson('b')])
    await sync(pc)
    await sync(phone)
  })

  it('brings a picture over, then writes nothing more', async () => {
    await pc.pictures.add(await picture('a', 1, 1000, 0.1))
    await sync(pc)
    expect((await sync(phone)).received).toBe(true)
    expect(await infos(phone)).toEqual(await infos(pc))
    expect(await contentOf(phone, 'a')).toBe(1)
    const { writes } = remote
    expect((await sync(pc)).received).toBe(false)
    expect((await sync(phone)).received).toBe(false)
    expect(remote.writes).toBe(writes)
  })

  it('ends the same everywhere when both devices changed pictures offline', async () => {
    await pc.pictures.bulkAdd([await picture('a', 1, 1000), await picture('b', 2, 1000)])
    await phone.pictures.add(await picture('a', 3, 2000))
    await sync(pc)
    await sync(phone)
    await sync(pc)
    expect(await infos(phone)).toEqual(await infos(pc))
    expect(await contentOf(pc, 'a')).toBe(3)
    expect(await contentOf(phone, 'b')).toBe(2)
  })

  it('settles when both devices changed a picture at the very same time', async () => {
    await pc.pictures.add(await picture('a', 1, 1000, 0.1))
    await phone.pictures.add(await picture('a', 1, 1000, 0.2))
    await sync(pc)
    await sync(phone)
    await sync(pc)
    expect(await infos(phone)).toEqual(await infos(pc))
    const { writes } = remote
    await sync(phone)
    await sync(pc)
    expect(remote.writes).toBe(writes)
  })

  it('keeps both changes when two devices write at the same moment', async () => {
    await pc.pictures.add(await picture('a', 1, 1000))
    await phone.pictures.add(await picture('b', 2, 1000))
    remote.interrupt = () => syncPictures(phone, remote)
    await syncPictures(pc, remote)
    await syncPictures(phone, remote)
    expect(await infos(phone)).toEqual(await infos(pc))
    expect(await pc.pictures.count()).toBe(2)
  })

  it('moves a new framing without sending the picture again', async () => {
    await pc.pictures.add(await picture('a', 1, 1000))
    await sync(pc)
    await sync(phone)
    await phone.pictures.put(await picture('a', 1, 2000, 0.25))
    const puts: string[] = []
    const put = remote.put.bind(remote)
    remote.put = (path, data) => {
      puts.push(path)
      return put(path, data)
    }
    await sync(phone)
    expect(puts).toEqual(['/pictures.json.gz'])
    await sync(pc)
    expect((await pc.pictures.get('a'))?.image?.crop.x).toBe(0.25)
    expect(await contentOf(pc, 'a')).toBe(1)
  })

  it('keeps a removed picture away', async () => {
    await pc.pictures.add(await picture('a', 1, 1000))
    await sync(pc)
    await sync(phone)
    await phone.pictures.put(removed('a', 2000))
    await sync(phone)
    await sync(pc)
    await sync(phone)
    expect(await infos(pc)).toEqual([removed('a', 2000)])
    expect(await infos(phone)).toEqual([removed('a', 2000)])
  })

  it('changes nothing about lessons and words', async () => {
    await pc.terms.add(newTerm({ lang: 'es', text: 'uno', parts: ['uno'] }, 1000))
    await sync(pc)
    const state = remote.files.get('/state.json.gz')?.data as Uint8Array
    await pc.pictures.add(await picture('a', 1, 1000))
    await sync(pc)
    expect(remote.files.get('/state.json.gz')?.data).toBe(state)
    expect(strFromU8(gunzipSync(state))).not.toContain('picture')
  })

  it('survives a device with an older version that reads, edits and syncs in between', async () => {
    await pc.pictures.add(await picture('a', 1, 1000))
    await sync(pc)
    await syncOld(phone)
    await phone.lessons.put({ ...lesson('a', 'Tres.'), updatedAt: 9000 })
    await syncOld(phone)
    await sync(pc)
    expect((await pc.lessons.get('a'))?.text).toBe('Tres.')
    expect(await contentOf(pc, 'a')).toBe(1)
    const { writes } = remote
    for (let i = 0; i < 3; i++) {
      await syncOld(phone)
      await sync(pc)
    }
    expect(remote.writes).toBe(writes)
    // Once that device is updated, it gets the picture too.
    await sync(phone)
    expect(await contentOf(phone, 'a')).toBe(1)
  })

  it('goes away with its lesson, also when an older version deleted it', async () => {
    await pc.pictures.bulkAdd([await picture('a', 1, 1000), await picture('b', 2, 1000)])
    await sync(pc)
    await syncOld(phone)
    await phone.lessons.delete('a')
    await phone.tombstones.add({ id: 'lesson:a', at: 2000 })
    await syncOld(phone)
    await sync(pc)
    expect(await pc.pictures.toCollection().primaryKeys()).toEqual(['b'])
    await sync(phone)
    expect(await phone.pictures.toCollection().primaryKeys()).toEqual(['b'])
  })

  it('waits for a lesson that has not arrived, and passes its picture on', async () => {
    await pc.lessons.add(lesson('c'))
    await pc.pictures.add(await picture('c', 1, 1000))
    await syncPictures(pc, remote)
    await phone.pictures.add(await picture('a', 2, 1000))
    await syncPictures(phone, remote)
    expect(await phone.pictures.toCollection().primaryKeys()).toEqual(['a'])
    await sync(pc)
    await sync(phone)
    expect(await contentOf(phone, 'c')).toBe(1)
    expect(await contentOf(pc, 'a')).toBe(2)
  })

  it('skips a missing or damaged file, brings the others, and tries again', async () => {
    await pc.pictures.bulkAdd([await picture('a', 1, 1000), await picture('b', 2, 1000)])
    await sync(pc)
    const path = `/pictures/${await hashOfFile(bytes(1))}.jpg`
    const good = remote.files.get(path)
    await remote.put(path, bytes(9))
    await sync(phone)
    expect(await phone.pictures.toCollection().primaryKeys()).toEqual(['b'])
    remote.files.delete(path)
    await sync(phone)
    expect(await phone.pictures.count()).toBe(1)
    remote.files.set(path, good as never)
    await sync(phone)
    expect(await contentOf(phone, 'a')).toBe(1)
  })

  it('changes nothing here when the list is damaged or from a newer version', async () => {
    await phone.pictures.add(await picture('a', 1, 1000))
    await remote.put('/pictures.json.gz', new Uint8Array([1, 2, 3]))
    await expect(syncPictures(phone, remote)).rejects.toThrow(/damaged/)
    expect(await contentOf(phone, 'a')).toBe(1)
    expect(files()).toEqual([])
  })

  it('keeps unused files for a month, and used ones for good', async () => {
    await pc.pictures.bulkAdd([await picture('a', 1, 1000), await picture('b', 2, 1000)])
    await sync(pc)
    await pc.pictures.put(await picture('a', 3, 2000))
    await sync(pc)
    await cleanUpPictures(remote)
    expect(files()).toHaveLength(3)
    await cleanUpPictures(remote, Date.now() + 40 * 86_400_000)
    expect(files()).toHaveLength(2)
    await sync(phone)
    expect(await contentOf(phone, 'a')).toBe(3)
    expect(await contentOf(phone, 'b')).toBe(2)
  })
})

describe('backups', () => {
  const save = async (db: AppDatabase) =>
    JSON.stringify({ ...(await createBackup(db)), pictures: await savePictures(db) })
  const open = async (db: AppDatabase, file: string) => {
    const backup = parseBackup(file)
    const pictures = await readPictures(file)
    await mergeBackup(db, backup)
    return mergePictures(db, pictures)
  }

  it('hold pictures, and opening one twice changes nothing more', async () => {
    await pc.lessons.bulkAdd([lesson('a'), lesson('b')])
    await pc.pictures.bulkAdd([await picture('a', 1, 1000), removed('b', 1000)])
    const file = await save(pc)
    expect(await open(phone, file)).toBe(2)
    expect(await infos(phone)).toEqual(await infos(pc))
    expect(await contentOf(phone, 'a')).toBe(1)
    expect(await open(phone, file)).toBe(0)
  })

  it('never put an older picture over a newer one', async () => {
    await pc.lessons.add(lesson('a'))
    await pc.pictures.add(await picture('a', 1, 1000))
    const file = await save(pc)
    await pc.pictures.put(await picture('a', 2, 2000))
    await open(pc, file)
    expect(await contentOf(pc, 'a')).toBe(2)
  })

  it('from before there were pictures still open, and damaged ones are refused', async () => {
    await pc.lessons.add(lesson('a'))
    const old = JSON.stringify(await createBackup(pc))
    expect(await readPictures(old)).toEqual([])
    const good = JSON.parse(JSON.stringify([await picture('a', 1, 1000)]))[0]
    const file = (data: unknown) => JSON.stringify({ pictures: [{ ...good, data }] })
    expect(await readPictures(file(btoa('\xff\xd8\x01')))).toHaveLength(1)
    for (const data of [btoa('\xff\xd8\x02'), '***', undefined]) {
      await expect(readPictures(file(data))).rejects.toThrow(/damaged/)
    }
    await expect(readPictures('{"pictures":[{"lessonId":1}]}')).rejects.toThrow(/damaged/)
  })
})
