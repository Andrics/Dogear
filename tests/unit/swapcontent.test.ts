// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, type Lesson } from '../../src/db'
import { buildLesson } from '../../src/lib/lesson'
import { newTerm } from '../../src/lib/terms'
import { setBookmark, updatePlace } from '../../src/store'
import { swapContent } from '../../src/swap'

vi.hoisted(() => {
  Object.assign(globalThis, { window: { location: { protocol: 'http:' } } })
})

const file = (name: string) => new File([name], name)
const lesson = async (id = 'a') => (await db.lessons.get(id)) as Lesson
const everything = async () => ({
  lessons: await db.lessons.toArray(),
  recordings: (await db.recordings.toArray()).map(({ blob: _, ...r }) => r),
  videos: await db.videos.toArray(),
  terms: await db.terms.toArray(),
})

beforeEach(async () => {
  for (const table of [db.lessons, db.recordings, db.videos, db.terms]) await table.clear()
  const cues = [{ start: 0, end: 1 }]
  await db.lessons.add(
    buildLesson({ title: 'a', text: 'Uno. Dos. Tres.', cues }, 'es', {
      id: 'a',
      position: 1,
      furthest: 2,
    }),
  )
  await db.recordings.add({ lessonId: 'a', name: 'old.mp3', blob: new Blob(['old']) })
  await db.videos.add({ lessonId: 'a', name: 'old.mp4', time: 7, chosenAt: 1, synced: 'rev1' })
  await db.terms.add(newTerm({ lang: 'es', text: 'uno', parts: ['uno'] }, 1))
})

describe('swapContent', () => {
  it('changes everything or nothing', async () => {
    const before = await everything()
    const broken = vi.spyOn(db.videos, 'put').mockRejectedValue(new Error('no room'))
    await expect(
      swapContent(await lesson(), {
        text: 'Otro texto.',
        recording: file('new.mp3'),
        video: { name: 'new.mp4', file: file('new.mp4') },
      }),
    ).rejects.toThrow('no room')
    broken.mockRestore()
    expect(await everything()).toEqual(before)
  })

  it('leaves text, timing and place alone when only a file is replaced', async () => {
    const before = await lesson()
    await swapContent(before, { recording: file('new.mp3') })
    expect(await lesson()).toEqual({ ...before, updatedAt: expect.any(Number) })
    expect((await db.recordings.get('a'))?.name).toBe('new.mp3')
  })

  it('undoes all of it, also after the new video was sent', async () => {
    const before = await everything()
    const { undo } = await swapContent(await lesson(), {
      text: 'Otro texto.',
      recording: file('new.mp3'),
      video: { name: 'new.mp4', file: file('new.mp4') },
    })
    expect(await db.videos.get('a')).toMatchObject({ name: 'new.mp4', replaces: 'rev1' })
    await db.videos.update('a', { synced: 'rev2' })
    await undo()
    const { updatedAt: _, edition, ...now } = await lesson()
    const { updatedAt: __, ...old } = before.lessons[0] as Lesson
    expect(now).toEqual(old)
    // Going back is a change like any other, so that it reaches the other devices.
    expect(Object.values(edition?.versions ?? {})).toEqual([2])
    expect((await everything()).recordings).toEqual(before.recordings)
    const video = await db.videos.get('a')
    expect(video).toMatchObject({ name: 'old.mp4', time: 7, replaces: 'rev2' })
    expect(video?.synced).toBeUndefined()
    expect((await everything()).terms).toEqual(before.terms)
  })

  it('does not undo over a change that came in since', async () => {
    const { undo } = await swapContent(await lesson(), { text: 'Otro texto.' })
    await swapContent(await lesson(), { text: 'Uno más.' })
    await expect(undo()).rejects.toThrow(/changed again/)
    expect((await lesson()).text).toBe('Uno más.')
  })

  it('keeps what another device changed while the form was open', async () => {
    const seen = await lesson()
    await swapContent(seen, { text: 'Otro texto.' })
    const { keptOther } = await swapContent(seen, { text: 'El mío.' })
    expect(keptOther).toBe(true)
    expect((await db.lessons.toArray()).map((l) => l.text).sort()).toEqual([
      'El mío.',
      'Otro texto.',
    ])
    expect(await db.recordings.count()).toBe(2)
    // A new title alone never brings the old text back.
    await swapContent(seen, { title: 'b' })
    expect(await lesson()).toMatchObject({ title: 'b', text: 'El mío.' })
  })

  it('says so when the lesson was deleted meanwhile', async () => {
    const seen = await lesson()
    await db.lessons.clear()
    await expect(swapContent(seen, { text: 'x' })).rejects.toThrow(/was deleted/)
  })
})

it('stores no place or bookmark of a text that was replaced', async () => {
  const seen = await lesson()
  await swapContent(seen, { text: 'Otro texto.' })
  expect(await updatePlace(seen, { position: 2, furthest: 3 })).toBe(false)
  await setBookmark(seen, 2, true)
  expect(await lesson()).toMatchObject({ position: 0, furthest: 0 })
  expect((await lesson()).bookmarks).toBeUndefined()
})
