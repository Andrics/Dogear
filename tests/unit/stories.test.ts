import { beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase, type Lesson } from '../../src/db'
import { createBackup, mergeBackup, parseBackup } from '../../src/lib/backup'
import { replaceContent } from '../../src/lib/lesson'
import { type Credit, isCredit, levelOf, type StoryFile } from '../../src/lib/stories'
import { pairSentences, storyLesson, withTiming } from '../../src/lib/storylesson'
import {
  jpegSize,
  oneOrBoth,
  readPage,
  readReaders,
  readStory,
  readTable,
} from '../../stories/source'
import { faultOf, pausesOf, timeLines } from '../../stories/voices'

const credit: Credit = {
  text: 'Ana',
  pictures: 'Ben',
  translation: 'Chie',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  project: 'African Storybook',
  url: 'https://example.org/story',
}
const story: StoryFile = {
  title: '牛',
  pages: [
    { text: '牛がいます。', english: 'There is a cow.' },
    { text: '大きいです。水を飲みます。', english: 'It is big. It drinks water.' },
    { text: '寝ます。', english: 'It is tired. It sleeps.' },
    { text: '朝です。起きます。', english: 'It wakes up in the morning.' },
  ],
  credit,
}
const offer = { id: '0004', level: 2 as const, pages: 4 }

describe('reading the originals', () => {
  const source = `# A **big** cow

##
Cow is not
bothered by cars.
She walks on.

##

##
The end.

##
* License: [CC-BY]
* Text: Ana Lee, Ben: the second
* Translation: @chie
* Language: en
`

  it('joins broken lines, keeps empty pages in place and reads who made it', () => {
    const { title, pages, about } = readStory(source, 'en')
    expect(title).toBe('A big cow')
    expect(pages).toEqual(['Cow is not bothered by cars.\nShe walks on.', '', 'The end.'])
    expect(about).toMatchObject({
      license: '[CC-BY]',
      text: 'Ana Lee, Ben: the second',
      translation: '@chie',
    })
  })

  it('puts no space into Japanese', () => {
    expect(readStory('# 牛\n\n##\n牛が\nいます。\n\n##\n* Text: A', 'ja').pages).toEqual([
      '牛がいます。',
    ])
  })

  it('tells licenses apart in every table the project uses', () => {
    const by = 'https://creativecommons.org/licenses/by/4.0/'
    const table = readTable(`
Index # | Title | License
0001 | [One](http://x.org) | [CC-BY](${by}) | [ar](https://y.org), [ja](https://y.org)
0002 | [Two](http://x.org) | [CC-BY-NC](https://creativecommons.org/licenses/by-nc/3.0/)
0003 | _Three_ | **Ana, Ben** | CC BY
0004 | _Four_ | **BY Someone** | CC BY-NC
0005 | [Five](http://x.org) | **Ana** | [BY-NC](https://z.org)
0006 | [Six](http://x.org) | nothing here`)
    expect([...table.values()].map((l) => l.license)).toEqual([
      'CC BY',
      'CC BY-NC',
      'CC BY',
      'CC BY-NC',
      'CC BY-NC',
      'CC',
    ])
    expect(table.get('0001')).toMatchObject({ title: 'One', licenseUrl: by })
    expect(table.get('0003')?.title).toBe('Three')
  })

  it('finds the size of a JPEG', () => {
    const frame = [0xff, 0xc0, 0, 11, 8, 0x01, 0x02, 0x02, 0x03, 1, 0, 0, 0]
    const file = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, ...frame])
    expect(jpegSize(file)).toEqual({ width: 0x203, height: 0x102 })
    expect(jpegSize(new Uint8Array([1, 2, 3]))).toBeNull()
  })
})

describe('reading the recordings', () => {
  const by = 'https://creativecommons.org/licenses/by/4.0/'

  it('reads the text, the people and the license from the page of a story', () => {
    const cover = (label: string, name: string) =>
      `<h3><span class="tooltip"><img src="x.svg" alt="${label} by"></span> ${name}</h3>`
    const page = (text: string) => `
      <div class="column level2-txt def"><h3 dir="rtl">\n\t${text}\n</h3></div>
      <div class="column level2-txt l1"><h3>\nIn English.\n</h3></div>`
    const html = `<h1><span class="def">La vache</span></h1>
      ${cover('Written', 'Ana')}${cover('Illustrated', 'Ben')}
      ${cover('Translated', 'Chloé')}${cover('Read', 'Dora')}
      ${page('«&nbsp;Bonjour&nbsp;», dit\nla vache.\nElle part.')}${page('Fin.')}
      <a rel="license" href="${by}">`
    expect(readPage(html, 'fr')).toEqual({
      title: 'La vache',
      pages: ['«\u00a0Bonjour\u00a0», dit la vache.\nElle part.', 'Fin.'],
      about: {
        text: 'Ana',
        illustration: 'Ben',
        translation: 'Chloé',
        voice: 'Dora',
        license: by,
      },
    })
  })

  it('reads the license of each recording and who is heard', () => {
    const source = `
ISO code | Language name | Reader
-------- | ------------- | ------
fr | French | Ana Lee
pt | Portuguese (Brazil) | Ben\t\t

[0001](http://x.org) | [One](http://x.org) | one | [CC BY](${by})
[0002](http://x.org) | [Two](http://x.org) | two | [CC BY-NC](https://z.org)`
    expect([...readReaders(source)]).toEqual([
      ['fr', 'Ana Lee'],
      ['pt', 'Ben'],
    ])
    expect([...readTable(source)].map(([id, l]) => [id, l.license])).toEqual([
      ['0001', 'CC BY'],
      ['0002', 'CC BY-NC'],
    ])
    expect(oneOrBoth('Ana Lee', 'Ana Maria')).toBe('Ana Maria')
    expect(oneOrBoth('Ana Lee', 'Eva Roy')).toBe('Ana Lee or Eva Roy')
  })

  it('refuses recordings that are cut off, too long or missing', () => {
    const pages = ['Una vaca muy grande.', 'Come hierba en el campo.', 'Se duerme bajo un árbol.']
    expect(faultOf(2, [2.4, 2.8, 2.7], pages)).toBeNull()
    expect(faultOf(2, [2.4, 0.4, 2.7], pages)).toContain('page 2')
    expect(faultOf(2, [2.4, 2.8, 30], pages)).toContain('page 3')
    expect(faultOf(25, [2.4, 2.8, 2.7], pages)).toContain('title')
    expect(faultOf(2, [2.4, 2.8], pages)).toContain('2 recordings for 3 pages')
  })

  it('finds pauses, and ends lines at them', () => {
    const rate = 1000
    const sound = Int16Array.from({ length: 4 * rate }, (_, i) => {
      const quiet = (i >= 1500 && i < 2000) || (i >= 500 && i < 560)
      return quiet ? 3 : i % 2 ? 9000 : -9000
    })
    const pauses = pausesOf(sound, rate)
    expect(pauses).toHaveLength(1)
    expect(pauses[0]?.start).toBeCloseTo(1.5)
    expect(pauses[0]?.end).toBeCloseTo(2)
    const cues = timeLines(['Una vaca come.', 'Otra vaca duerme.'], 4, pauses)
    expect(cues.map((c) => [c.start, c.end].map((n) => Number(n.toFixed(2))))).toEqual([
      [0, 1.75],
      [1.75, 4],
    ])
    // Without a pause it goes by the letters.
    expect(timeLines(['abcd', 'abcd'], 4, [])[0]?.end).toBe(2)
  })
})

describe('a story as a lesson', () => {
  it('gives sentences their English only where they pair up', () => {
    expect(pairSentences(story.pages, 'ja')).toEqual([
      'There is a cow.',
      'It is big.',
      'It drinks water.',
      'It is tired. It sleeps.',
      '',
      '',
    ])
    expect(pairSentences([{ text: 'Hola.' }], 'es')).toBeUndefined()
  })

  it('has a translation for each sentence, its credit and a place in the course', () => {
    const lesson = storyLesson(offer, story, 'ja')
    expect(lesson).toMatchObject({ id: 'story-ja-0004', course: 'Easy stories', credit })
    expect(lesson.translations).toHaveLength(lesson.sentences)
  })

  it('sorts by the words that come with each picture', () => {
    expect([levelOf(48, 8), levelOf(200, 10), levelOf(500, 10)]).toEqual([1, 2, 3])
  })

  it('keeps the credit when the text is edited, and drops it for another text', () => {
    const lesson = storyLesson(offer, story, 'ja')
    const edited = replaceContent(lesson, { text: `${lesson.text}\n終わり。` }, 'pc')
    expect(edited.credit).toEqual(credit)
    expect(replaceContent(lesson, { text: '私の日記。' }, 'pc').credit).toBeUndefined()
  })

  it('gets the timing of its recording, unless the person changed the text', () => {
    const cues = story.pages.map((_, i) => ({ start: i, end: i + 1 }))
    const voice = { name: 'Dora', license: 'CC BY', licenseUrl: credit.url, url: credit.url, cues }
    const spoken = { ...story, voice }
    const plain = { ...storyLesson(offer, story, 'ja'), position: 2, furthest: 3, updatedAt: 70 }
    const timed = withTiming(plain, offer, spoken, 'pc')
    expect(timed).toMatchObject({ cues, position: 2, furthest: 3, updatedAt: 70, credit })
    expect(timed.translations).toEqual(plain.translations)
    expect(timed.text).toBe(plain.text)

    const mine = replaceContent(plain, { text: `${plain.text}\n終わり。` }, 'pc')
    expect(withTiming(mine, offer, spoken, 'pc')).toBe(mine)

    // An edition of before the recordings, with other words.
    const older = { ...plain, text: plain.text.replace('大きい', '小さい'), title: '子牛' }
    expect(withTiming(older, offer, spoken, 'pc')).toMatchObject({
      text: plain.text,
      title: '牛',
      cues,
      credit,
    })
  })

  it('only accepts credits with safe links', () => {
    expect(isCredit(credit)).toBe(true)
    expect(isCredit({ ...credit, url: 'javascript:alert(1)' })).toBe(false)
    expect(isCredit({ ...credit, text: '' })).toBe(false)
  })
})

describe('stories on two devices', () => {
  let n = 0
  let one: AppDatabase
  let two: AppDatabase
  beforeEach(() => {
    one = new AppDatabase(`story-one-${++n}`)
    two = new AppDatabase(`story-two-${n}`)
  })
  const carry = async (from: AppDatabase, to: AppDatabase) =>
    mergeBackup(to, parseBackup(JSON.stringify(await createBackup(from))))
  const only = async (db: AppDatabase) => (await db.lessons.toArray())[0] as Lesson

  it('a fresh download never undoes reading elsewhere', async () => {
    const lesson = storyLesson(offer, story, 'ja', 0, 100)
    await one.lessons.add({ ...lesson, furthest: 3, position: 2, updatedAt: 200 })
    await two.lessons.add(storyLesson(offer, story, 'ja', 0, 5000))
    await carry(two, one)
    await carry(one, two)
    for (const db of [one, two]) expect(await only(db)).toMatchObject({ furthest: 3, position: 2 })
  })

  it('timing reaches a device that read on without it, and the place stays', async () => {
    const cues = story.pages.map((_, i) => ({ start: i, end: i + 1 }))
    const voice = { name: 'Dora', license: 'CC BY', licenseUrl: credit.url, url: credit.url, cues }
    const plain = storyLesson(offer, story, 'ja', 0, 100)
    await one.lessons.add({ ...plain, furthest: 3, position: 2, updatedAt: 200 })
    await two.lessons.add(withTiming(plain, offer, { ...story, voice }, 'pc', 5000))
    await carry(one, two)
    await carry(two, one)
    for (const db of [one, two]) {
      expect(await only(db)).toMatchObject({ furthest: 3, position: 2, cues })
      expect(await db.lessons.count()).toBe(1)
    }
    expect((await carry(two, one)).changed).toBe(false)
  })

  it('one that is downloaded again stays, although it was deleted before', async () => {
    await two.tombstones.add({ id: 'lesson:story-ja-0004', at: 900 })
    await one.lessons.add(storyLesson(offer, story, 'ja', 900))
    await carry(one, two)
    await carry(two, one)
    for (const db of [one, two]) expect(await db.lessons.count()).toBe(1)
  })

  it('gets its credit back after an older version of the app dropped it', async () => {
    const lesson = storyLesson(offer, story, 'ja')
    const { credit: _, ...without } = lesson
    await one.lessons.add(lesson)
    await two.lessons.add({ ...without, text: `${lesson.text}\n終わり。`, updatedAt: 500 })
    await carry(two, one)
    expect((await only(one)).credit).toEqual(credit)
    expect((await only(one)).text).toContain('終わり')
    await carry(one, two)
    expect((await only(two)).credit).toEqual(credit)
    // Both agree now, so nothing goes back and forth.
    expect((await carry(two, one)).changed).toBe(false)
  })
})
