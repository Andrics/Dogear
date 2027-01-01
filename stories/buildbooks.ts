// Makes the files of the classic audiobooks that Dogear offers for download: their text, and when
// each sentence is read. The sound isn't here, because the app gets it from the Internet Archive.
//
//   node stories/buildbooks.ts <folder for the results>
//
// It only needs stories/books.json and what stories/matchbooks.ts left in stories/books.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BOOK_LANGUAGES,
  BOOKS_FORMAT,
  type BookList,
  type BookOffer,
  LIBRIVOX,
  PUBLIC_DOMAIN,
} from '../src/lib/books.ts'
import { isCredit, isVoice, type PublishedFile, type StoryFile } from '../src/lib/stories.ts'
import { type BookSource, chapterTitle, type MatchedBook } from './books.ts'

const [to] = process.argv.slice(2)
if (!to) throw new Error('Say where the results go.')
mkdirSync(to, { recursive: true })
const here = import.meta.dirname

const FREE = {
  license: PUBLIC_DOMAIN,
  licenseUrl: 'https://creativecommons.org/publicdomain/mark/1.0/',
}

function publish(name: string, data: string): PublishedFile {
  const bytes = Buffer.from(data)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const file = `${name}-${sha256.slice(0, 10)}.json`
  writeFileSync(join(to as string, file), bytes)
  return { file: `stories/${file}`, size: bytes.length, sha256 }
}

function textOf({ lang, gutenberg, aozora, wikisource }: BookSource) {
  if (gutenberg) {
    return { project: 'Project Gutenberg', url: `https://www.gutenberg.org/ebooks/${gutenberg}` }
  }
  if (aozora) {
    return { project: 'Aozora Bunko', url: `https://www.aozora.gr.jp/cards/${aozora}.html` }
  }
  const page = wikisource?.pages?.[0] ?? wikisource?.range?.[0].replace(/\/.*/, '') ?? ''
  const url = `https://${lang}.wikisource.org/wiki/${encodeURIComponent(page.replaceAll(' ', '_'))}`
  return { project: 'Wikisource', url }
}

const sources: BookSource[] = JSON.parse(readFileSync(join(here, 'books.json'), 'utf8'))
const problems: string[] = []
const lists = new Map<string, BookOffer[]>()
for (const source of sources) {
  const { lang, id, title, english, author, year, reader, archive } = source
  const name = `${lang}-${id}`
  const matched = join(here, 'books', `${name}.json`)
  if (!existsSync(matched)) {
    problems.push(`${name} was never matched`)
    continue
  }
  const { chapters }: MatchedBook = JSON.parse(readFileSync(matched, 'utf8'))
  const credit = { text: author, ...FREE, ...textOf(source) }
  const place = `https://archive.org/details/${archive}`
  const offer: BookOffer = {
    id,
    title,
    ...(english !== title && { english }),
    author,
    reader,
    year,
    chapters: chapters.map((chapter) => {
      const voice = { name: reader, ...FREE, project: LIBRIVOX, url: place }
      const lines = chapter.paragraphs.flat()
      if (!isCredit(credit) || !isVoice(voice) || lines.length === 0) {
        problems.push(`${name} isn't complete`)
      }
      const number = String(chapter.place).padStart(3, '0')
      const called = chapterTitle(source, chapter.place, chapter.title)
      const file: StoryFile = {
        title: called,
        pages: chapter.paragraphs.map((p) => ({ text: p.map(([, , text]) => text).join('\n') })),
        credit,
        voice: { ...voice, cues: lines.map(([start, end]) => ({ start, end })) },
      }
      return {
        id: `${id}-${number}`,
        title: called,
        book: title,
        place: chapter.place,
        seconds: Math.round(chapter.seconds),
        sound: {
          url: `https://archive.org/download/${archive}/${encodeURIComponent(chapter.file)}`,
          size: chapter.size,
        },
        ...publish(`book-${name}-${number}`, JSON.stringify(file)),
      }
    }),
  }
  if (!BOOK_LANGUAGES.has(lang)) problems.push(`The app doesn't know that ${lang} has books`)
  lists.set(lang, [...(lists.get(lang) ?? []), offer])
}
for (const lang of BOOK_LANGUAGES) {
  const books = lists.get(lang) ?? []
  if (books.length === 0) problems.push(`There are no books for ${lang}`)
  // The shortest first, since that is the easiest to finish.
  const length = ({ chapters }: BookOffer) => chapters.reduce((n, c) => n + c.seconds, 0)
  books.sort((a, b) => length(a) - length(b))
  const list: BookList = { format: BOOKS_FORMAT, books }
  writeFileSync(join(to, `books-${lang}.json`), JSON.stringify(list))
  const hours = books.reduce((n, b) => n + length(b), 0) / 3600
  console.log(`${lang}  ${books.length} books, ${hours.toFixed(1)} hours`)
}
if (problems.length > 0) throw new Error(`Not good enough to publish:\n${problems.join('\n')}`)
