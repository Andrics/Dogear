import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { DownloadButton } from '../components/DictionaryDownload'
import { Icon } from '../components/Icon'
import { db } from '../db'
import { megabytes, useDownload } from '../dictionaries'
import {
  BOOK_LANGUAGES,
  type BookOffer,
  bytesOf,
  type ChapterOffer,
  chapterLessonId,
  duration,
  secondsOf,
} from '../lib/books'
import { language } from '../lib/languages'
import { useSettings } from '../store'
import { allChapters, downloadStories, getBooks } from '../stories'

/** Classic audiobooks with their text, by chapter. */
export function Books() {
  const { lang } = useSettings()
  const { name } = language(lang)
  const offered = BOOK_LANGUAGES.has(lang)
  const [books, setBooks] = useState<BookOffer[]>()
  const [problem, setProblem] = useState('')
  const [attempt, setAttempt] = useState(0)
  const here = useLiveQuery(async () => {
    const ids = await db.lessons.where('lang').equals(lang).primaryKeys()
    const heard = new Set(await db.recordings.toCollection().primaryKeys())
    return new Set(ids.filter((id) => heard.has(id)))
  }, [lang])

  // biome-ignore lint/correctness/useExhaustiveDependencies: another attempt asks again
  useEffect(() => {
    if (!offered) return
    const controller = new AbortController()
    setProblem('')
    getBooks(lang, controller.signal).then(setBooks, (error: Error) => {
      if (controller.signal.aborted) return
      setProblem(
        error instanceof TypeError ? "The audiobooks can't be reached right now." : error.message,
      )
    })
    return () => controller.abort()
  }, [lang, attempt, offered])

  return (
    <main className="page">
      <header className="page-head">
        <h1>{name} audiobooks</h1>
        <a className="button" href="#/library">
          <Icon name="back" />
          Library
        </a>
      </header>

      {!offered ? (
        <div className="empty">
          <h2>No {name} audiobooks yet</h2>
          <p>You can still add any {name} text and its recording yourself.</p>
          <a className="button primary" href="#/import">
            <Icon name="plus" />
            Add something
          </a>
        </div>
      ) : problem ? (
        <div className="empty">
          <p>{problem}</p>
          <button type="button" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </button>
        </div>
      ) : !books || !here ? (
        <p className="hint" role="status">
          <span className="spinner" aria-hidden="true" /> Finding audiobooks
        </p>
      ) : (
        <>
          <p>
            Classic books, read by volunteers of LibriVox. They were written long ago, for adults,
            so they are for when you read well already. Each chapter becomes a lesson, and the
            sentence being read lights up.
          </p>
          {books.map((book) => (
            <Book key={book.id} book={book} lang={lang} here={here} />
          ))}
          <p className="hint">
            The recordings come straight from the Internet Archive, where LibriVox keeps them. The
            books are in the public domain in the United States, and their authors died more than 70
            years ago. Elsewhere, look up whether that is enough in your country.
          </p>
        </>
      )}
    </main>
  )
}

function Book(props: { book: BookOffer; lang: string; here: Set<string> }) {
  const { book, lang, here } = props
  const { chapters } = book
  const all = allChapters(lang, book.id)
  const missing = chapters.filter((c) => !here.has(chapterLessonId(lang, c.id)))
  const some = missing.length < chapters.length
  const label = `${some ? 'Download the rest' : 'Download all'} (${megabytes(bytesOf(missing))})`
  return (
    <section className="book" aria-label={book.title}>
      <h2 lang={lang}>{book.title}</h2>
      <p className="hint">
        {book.english && `${book.english}, by `}
        {!book.english && 'By '}
        {book.author}, {book.year}. Read by {book.reader}. {duration(secondsOf(chapters))}
        {chapters.length > 1 && ` in ${chapters.length} chapters`}.
      </p>
      {missing.length > 1 && (
        <div className="all-stories">
          <DownloadButton
            id={all}
            what={`all chapters of ${book.title}`}
            label={label}
            name={`${label}, ${book.title}`}
            ready={`${book.title} is in your library`}
            start={() => downloadStories(all, missing, lang, true)}
          />
        </div>
      )}
      <details open={chapters.length === 1}>
        <summary>{chapters.length === 1 ? 'The whole book' : 'Chapters'}</summary>
        <ul>
          {chapters.map((chapter) => (
            <ChapterRow
              key={chapter.id}
              chapter={chapter}
              lang={lang}
              here={here.has(chapterLessonId(lang, chapter.id))}
              all={all}
            />
          ))}
        </ul>
      </details>
    </section>
  )
}

function ChapterRow(props: { chapter: ChapterOffer; lang: string; here: boolean; all: string }) {
  const { chapter, lang, here } = props
  const id = chapterLessonId(lang, chapter.id)
  const all = useDownload(props.all)
  const { title, book, seconds } = chapter
  const label = `Download (${megabytes(bytesOf([chapter]))})`
  return (
    <li className="story sentence-set">
      <div>
        <strong lang={lang}>{title}</strong>
        <span className="hint">{duration(seconds)}</span>
      </div>
      <div className="story-actions">
        {here ? (
          <a className="button" href={`#/read/${id}`} aria-label={`Read ${title}, ${book}`}>
            Read
          </a>
        ) : (
          !all && (
            <DownloadButton
              id={id}
              what={`${title}, ${book}`}
              label={label}
              name={`${label}, ${title}, ${book}`}
              ready={`${title} is in your library`}
              start={() => downloadStories(id, [chapter], lang, true)}
            />
          )
        )}
      </div>
    </li>
  )
}
