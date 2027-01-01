import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BOOK_LANGUAGES, type ChapterOffer, duration, runOn } from '../../src/lib/books'
import { replaceContent } from '../../src/lib/lesson'
import { offerLessonId, type StoryFile } from '../../src/lib/stories'
import { storyLesson, withTiming } from '../../src/lib/storylesson'
import type { Piece } from '../../src/listening/timing'
import {
  type BookSource,
  chapterTitle,
  kanjiNumber,
  matchBook,
  placeLines,
  rangesOf,
  settleCues,
  tidyChapter,
} from '../../stories/books'
import { readAozora, readGutenberg, readWikisource } from '../../stories/booktext'

describe('reading the texts', () => {
  it('takes a book out of a file from Project Gutenberg', () => {
    const source = `\ufeffThe Project Gutenberg eBook of X\r
\r
*** START OF THE PROJECT GUTENBERG EBOOK X ***\r
\r
CAPÍTULO I\r
\r
Era una _noche_\r
\r
Page 2\r
\r
muy oscura[1]. --¿Quién es?\r
\r
[Ilustración: un gato]\r
\r
* * * * *\r
\r
Fin.\r
\r
*** END OF THE PROJECT GUTENBERG EBOOK X ***\r
License`
    expect(readGutenberg(source)).toEqual([
      'CAPÍTULO I',
      'Era una noche muy oscura. — ¿Quién es?',
      'Fin.',
    ])
    expect(() => readGutenberg('<html>')).toThrow('not a text from Project Gutenberg')
  })

  it('leaves the readings and notes out of a page from Aozora Bunko', () => {
    const page = `<div class="main_text"><h3 class="o-midashi">一</h3><br />
　<ruby><rb>親譲</rb><rp>（</rp><rt>おやゆず</rt><rp>）</rp></ruby>りの<span class="notes">［＃注］</span>無鉄砲。<br />
「<img src="1.png" alt="※(「てへん＋主」、第3水準1-84-73)" class="gaiji" />」<br /></div>
<div class="bibliographical_information">底本</div>`
    const [heading, first, rare] = readAozora(page, (...place) =>
      `${place}` === '1,84,73' ? '拄' : '',
    )
    expect([heading, first]).toEqual(['一', '親譲りの無鉄砲。'])
    expect(rare).toBe('「拄」')
  })

  it('takes paragraphs out of a page from Wikisource', () => {
    const page =
      '<style>p{}</style><p>Ночь&#160;<b>первая</b><sup>[1]</sup>.</p><dl><dd>Стих,<br />ещё.</dd></dl>'
    expect(readWikisource(page)).toEqual(['Ночь первая.', 'Стих, ещё.'])
  })
})

describe('matching a book with its recordings', () => {
  const say = (text: string, start: number): Piece[] =>
    text.split(' ').map((word, i) => ({
      text: `${i ? ' ' : ''}${word}`,
      start: start + i * 0.5,
      end: start + i * 0.5 + 0.5,
    }))
  const sound = (file: string) => ({ file, title: file, size: 10, seconds: 20 })
  const paragraphs = [
    'Capítulo primero.',
    'El perro negro duerme. La casa está vacía.',
    'Capítulo segundo.',
    'Mañana lloverá mucho en toda la ciudad. Nadie quiere salir.',
  ]

  it('puts every sentence in its recording, without what was only said there', () => {
    const { file } = matchBook(
      { lang: 'es' },
      paragraphs,
      [sound('one'), sound('two')],
      [
        say('Esto es una grabación de LibriVox el perro negro duerme la casa está vacía', 0),
        say('Mañana lloverá mucho en toda la ciudad nadie quiere salir', 2),
      ],
    )
    expect(file.chapters.map(({ place }) => place)).toEqual([1, 2])
    const [one, two] = file.chapters.map((c) => c.paragraphs)
    expect(one?.map((p) => p.map(([, , text]) => text))).toEqual([
      ['El perro negro duerme.', 'La casa está vacía.'],
    ])
    expect(one?.[0]?.[0]?.[0]).toBeCloseTo(3, 0)
    expect(two?.[0]?.[1]?.[0]).toBeCloseTo(5.5, 0)
  })

  it('leaves out notes that nobody reads aloud', () => {
    const [, first = '', , last = ''] = paragraphs
    const { file } = matchBook(
      { lang: 'es' },
      [first, 'Xyz wkw qqq zzz xxx kkk www yyy.', last],
      [sound('one')],
      [
        [
          ...say('El perro negro duerme la casa está vacía', 0),
          ...say('mañana lloverá mucho en toda la ciudad nadie quiere salir', 5),
        ],
      ],
    )
    expect(file.chapters[0]?.paragraphs).toHaveLength(2)
  })

  it('leaves out a recording of something else', () => {
    const { file, report } = matchBook(
      { lang: 'es' },
      paragraphs,
      [sound('one')],
      [say('Zzz brr kkk fff', 0)],
    )
    expect(file.chapters).toEqual([])
    expect(report[0]).toMatch(/^BAD/)
  })

  it('goes by where most lines are, not by one far away', () => {
    const places = [1, ...new Array(70).fill(-1), 0, 0, 1, 1, -1, 1]
    expect(rangesOf(places, 3)).toEqual([
      [71, 73],
      [73, 77],
      [0, 0],
    ])
    expect(placeLines(['uno dos tres'], [[], say('uno dos tres', 0)])).toEqual([1])
  })

  it('gives a few missed lines the time between, and drops what was skipped', () => {
    const cue = (start: number) => ({ start, end: start + 1 })
    expect(settleCues([null, cue(1), null, null, cue(4), null])).toEqual([
      null,
      cue(1),
      cue(2),
      cue(3),
      cue(4),
      null,
    ])
    const skipped = new Array(9).fill(null)
    expect(settleCues([cue(1), ...skipped, cue(4)])).toEqual([cue(1), ...skipped, cue(4)])
  })

  it('leaves out what is not part of the book, and the heading of the next chapter', () => {
    const tidied = (...texts: string[]) =>
      tidyChapter({ paragraphs: texts.map((text) => [[0, 1, text]]) })
        .paragraphs.flat()
        .map((l) => l[2])
    expect(tidied('I', 'Данные', 'Era tarde.', '↑ Nota', 'CAPITOLO IV.', 'LA NOCHE')).toEqual([
      'I',
      'Era tarde.',
    ])
    expect(tidied('🙝🙟 "봄"', 'FINE')).toEqual(['"봄"', 'FINE'])
    expect(tidied('一', '寒い。', '二')).toEqual(['一', '寒い。'])
  })

  it('names the chapters', () => {
    const book = { title: 'Libro' } as BookSource
    expect(chapterTitle(book, 1, '01 - La casa')).toBe('La casa')
    expect(chapterTitle(book, 2, '02')).toBe('02')
    expect(chapterTitle({ ...book, titles: 'Parte {n}' }, 3, 'x')).toBe('Parte 3')
    expect(chapterTitle({ ...book, titles: ['A', 'B'] }, 2, 'x')).toBe('B')
    expect([1, 10, 11, 20, 56, 110].map(kanjiNumber)).toEqual([
      '一',
      '十',
      '十一',
      '二十',
      '五十六',
      '百十',
    ])
  })
})

it('only lists books whose authors died more than 70 years ago', () => {
  const books: BookSource[] = JSON.parse(readFileSync('stories/books.json', 'utf8'))
  for (const { died, year, id } of books) {
    expect(died, id).toBeLessThan(1955)
    // Older works are free in the United States. This one was already free in Japan in 1996.
    if (id !== 'gongitsune') expect(year, id).toBeLessThan(1931)
  }
  expect(new Set(books.map((b) => b.lang))).toEqual(BOOK_LANGUAGES)
  expect(new Set(books.map((b) => b.lang + b.id)).size).toBe(books.length)
})

describe('a chapter in the library', () => {
  const offer: Pick<ChapterOffer, 'id' | 'book' | 'place'> = {
    id: 'x-002',
    book: 'Libro',
    place: 2,
  }
  const free = { license: 'Public domain', licenseUrl: 'https://e.org', url: 'https://e.org' }
  const cues = [0, 1, 2].map((start) => ({ start, end: start + 1 }))
  const story: StoryFile = {
    title: 'Dos',
    pages: [{ text: 'Uno.\nDos.' }, { text: 'Tres.' }],
    credit: { text: 'Ana', project: 'Project Gutenberg', ...free },
    voice: { name: 'Ben', project: 'LibriVox', ...free, cues },
  }
  const lesson = withTiming(storyLesson(offer, story, 'es'), offer, story, 'me')

  it('has a line for every sentence and knows where paragraphs start', () => {
    expect(offerLessonId('es', offer)).toBe('book-es-x-002')
    expect(lesson).toMatchObject({ course: 'Libro', order: 2, starts: [0, 2], cues })
    const lines = [0, 1, 2].map((index) => ({ index }))
    const groups = (starts?: number[]) => runOn(lines, starts).map((g) => g.map((l) => l.index))
    expect(groups(lesson.starts)).toEqual([[0, 1], [2]])
    expect(groups()).toEqual([[0], [1], [2]])
    // A page can begin in the middle of a paragraph.
    expect(runOn(lines.slice(1), [0, 2]).length).toBe(2)
  })

  it('forgets the paragraphs when the lines change, but not when only the timing does', () => {
    const { text } = lesson
    expect(replaceContent(lesson, { text: 'Uno.\nTres.' }, 'me').starts).toBeUndefined()
    expect(replaceContent(lesson, { text }, 'me').starts).toEqual([0, 2])
  })
})

it('says how long a book is', () => {
  expect([20, 600, 3600, 14_700].map(duration)).toEqual(['1 min', '10 min', '1 h', '4 h 5 min'])
})
