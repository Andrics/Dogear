import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { setBackHandler } from '../back'
import { HeadMenu } from '../components/HeadMenu'
import { Icon } from '../components/Icon'
import {
  type Selection,
  SentenceText,
  selectedIn,
  setStage,
  WordArea,
} from '../components/LessonText'
import { ReaderOptions } from '../components/ReaderOptions'
import { Recorder, type RecorderHandle } from '../components/Recorder'
import { toast, toastError } from '../components/Toast'
import { WithLesson } from '../components/WithLesson'
import { type Selected, WordPanel } from '../components/WordPanel'
import { db, type Lesson } from '../db'
import { language } from '../lib/languages'
import { countWords, type WordCounts } from '../lib/lesson'
import type { Status } from '../lib/terms'
import { pageOf, paginate, parseText } from '../lib/text'
import { go } from '../router'
import { speak, stopSpeaking } from '../speech'
import {
  count,
  getVocabulary,
  markKnown,
  markOpened,
  undoMarkKnown,
  updateLesson,
  useSettings,
  type Vocabulary,
} from '../store'
import { useStudyTime } from '../studytime'

export function Reader({ id }: { id: string }) {
  return (
    <WithLesson id={id}>
      {(lesson, vocabulary) => <LessonReader key={id} lesson={lesson} vocabulary={vocabulary} />}
    </WithLesson>
  )
}

function LessonReader({ lesson, vocabulary }: { lesson: Lesson; vocabulary: Vocabulary }) {
  const settings = useSettings()
  const { lang, text } = lesson
  const paragraphs = useMemo(() => parseText(text, lang), [text, lang])
  const pages = useMemo(() => paginate(paragraphs), [paragraphs])
  const pageIndex = pageOf(pages, lesson.position)
  const page = pages[pageIndex]
  const sentences = useMemo(
    () => new Map(page?.paragraphs.flatMap((p) => p.sentences.map((s) => [s.index, s])) ?? []),
    [page],
  )

  const [selection, setSelection] = useState<Selection | null>(null)
  const [menu, setMenu] = useState<'options' | null>(null)
  const showOptions = useCallback((open: boolean) => setMenu(open ? 'options' : null), [])
  const [reading, setReading] = useState<number | null>(null)
  const [recordingPlays, setRecordingPlays] = useState(false)
  const recorder = useRef<RecorderHandle>(null)
  const top = useRef<HTMLDivElement>(null)
  const hasRecording = useLiveQuery(
    async () => (await db.recordings.where('lessonId').equals(lesson.id).count()) > 0,
    [lesson.id],
  )
  const hasVideo = useLiveQuery(
    async () => (await db.videos.where('lessonId').equals(lesson.id).count()) > 0,
    [lesson.id],
  )

  // While a recording is paused, its last line stays lit, so that says nothing here.
  const listening = hasRecording ? recordingPlays : reading !== null
  useStudyTime(lang, listening ? 'listening' : 'reading', listening)

  useEffect(() => {
    markOpened(lesson.id).catch(toastError)
    return stopSpeaking
  }, [lesson.id])

  const norms = useMemo(
    () =>
      new Set(
        paragraphs.flatMap((p) =>
          p.sentences.flatMap((s) => s.tokens.flatMap((t) => (t.norm ? [t.norm] : []))),
        ),
      ),
    [paragraphs],
  )
  const counts = useMemo(() => countWords(norms, vocabulary.words), [norms, vocabulary])

  const newWords = useMemo(() => {
    const found = new Set<string>()
    for (const s of sentences.values()) {
      for (const t of s.tokens) if (t.norm && !vocabulary.words.has(t.norm)) found.add(t.norm)
    }
    return [...found]
  }, [sentences, vocabulary])

  const showPage = useCallback(
    async (index: number) => {
      const target = pages[index]
      if (!target) return
      setSelection(null)
      await updateLesson(lesson.id, { position: target.start })
      top.current?.scrollIntoView({ block: 'start' })
    },
    [lesson.id, pages],
  )

  /** Counts the page as read. Reading it again later adds nothing. */
  const finishPage = useCallback(
    async (index: number) => {
      const done = pages[index]
      if (!done) return
      const current = await db.lessons.get(lesson.id)
      const furthest = current?.furthest ?? 0
      if (done.end <= furthest) return
      const words = done.paragraphs
        .flatMap((p) => p.sentences)
        .filter((s) => s.index >= furthest)
        .reduce((n, s) => n + s.words, 0)
      await updateLesson(lesson.id, { furthest: done.end })
      await count(lang, 'read', words)
    },
    [lang, lesson.id, pages],
  )

  const turnPage = async (markRest: boolean) => {
    stopSpeaking()
    setReading(null)
    if (markRest && newWords.length > 0) {
      const ids = await markKnown(lang, newWords)
      toast(`${ids.length} ${ids.length === 1 ? 'word' : 'words'} marked as known`, {
        label: 'Undo',
        run: () => undoMarkKnown(lang, ids).catch(toastError),
      })
    }
    await finishPage(pageIndex)
    if (pageIndex + 1 < pages.length) await showPage(pageIndex + 1)
    else {
      await updateLesson(lesson.id, { finishedAt: Date.now(), position: 0 })
      if (!markRest || newWords.length === 0) toast('Lesson finished')
      go('library')
    }
  }

  // Reads on from a sentence, turning pages as it goes.
  const readAloud = useCallback(
    async (from: number) => {
      let index = pageOf(pages, from)
      try {
        for (; index < pages.length; index++) {
          const current = pages[index]
          if (!current) break
          for (const s of current.paragraphs.flatMap((p) => p.sentences)) {
            if (s.index < from) continue
            setReading(s.index)
            if (!(await speak(s.text, lang, settings.speechRate))) {
              // Something else is speaking now, or the person pressed pause.
              setReading((now) => (now === s.index ? null : now))
              return
            }
          }
          await finishPage(index)
          if (index + 1 < pages.length) await showPage(index + 1)
        }
      } catch (error) {
        toastError(error)
      }
      setReading(null)
    },
    [finishPage, lang, pages, settings.speechRate, showPage],
  )

  const toggleReading = () => {
    if (hasRecording) recorder.current?.toggle()
    else if (reading !== null) {
      stopSpeaking()
      setReading(null)
    } else void readAloud(selection?.sentence ?? page?.start ?? 0)
  }

  const words = useCallback(
    (sentence: number) =>
      sentences.get(sentence)?.tokens.flatMap((t, i) => (t.norm ? [i] : [])) ?? [],
    [sentences],
  )

  const extend = (by: 1 | -1) => {
    if (!selection) return
    const all = words(selection.sentence)
    const to = all[all.indexOf(selection.to) + by]
    if (to !== undefined && to >= selection.from) setSelection({ ...selection, to })
  }

  const move = (by: 1 | -1, onlyNew = false) => {
    const all = [...sentences.keys()].flatMap((s) => words(s).map((t) => ({ s, t })))
    let at = selection
      ? all.findIndex(
          (w) => w.s === selection.sentence && w.t === (by === 1 ? selection.to : selection.from),
        )
      : by === 1
        ? -1
        : all.length
    for (at += by; all[at]; at += by) {
      const { s, t } = all[at] as { s: number; t: number }
      const norm = sentences.get(s)?.tokens[t]?.norm
      if (onlyNew && norm && getVocabulary().words.has(norm)) continue
      setSelection({ sentence: s, from: t, to: t })
      return
    }
  }

  const selected = useMemo<Selected | null>(() => {
    const sentence = selection && sentences.get(selection.sentence)
    if (!sentence) return null
    return selectedIn(sentence, selection, lang, lesson.translations?.[sentence.index])
  }, [lang, lesson.translations, selection, sentences])

  const setStatus = (status: Status) => {
    if (selected) setStage(selected, status)
  }

  useEffect(() => {
    setBackHandler(() => {
      if (menu) setMenu(null)
      else if (selection) setSelection(null)
      else return false
      return true
    })
    return () => setBackHandler(null)
  }, [menu, selection])

  // Rebuilt on every render on purpose, so it always sees the current page and selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (target.closest('input, textarea, select, dialog')) return
      const key = e.key.toLowerCase()
      const rtl = language(lang).rtl ? -1 : 1
      if (key === 'arrowright' || key === 'arrowleft') {
        const by = ((key === 'arrowright' ? 1 : -1) * rtl) as 1 | -1
        if (e.shiftKey) extend(by)
        else move(by)
      } else if (key === 'n') move(1, true)
      else if (/^[1-4]$/.test(key)) setStatus(Number(key) as Status)
      else if (key === 'k') setStatus(5)
      else if (key === 'x') setStatus(0)
      else if (key === 's' && selected) {
        speak(selected.text, lang, settings.speechRate).catch(toastError)
      } else if (key === 'p') toggleReading()
      else if (key === '[') void showPage(pageIndex - 1)
      else if (key === ']') turnPage(false).catch(toastError)
      else if (key === 'escape' && menu) setMenu(null)
      else if (key === 'escape') setSelection(null)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    if (!selection) return
    document
      .querySelector(`[data-s="${selection.sentence}"][data-t="${selection.from}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [selection])

  // Follows a recording: shows the page and lights up the line being spoken.
  const onCue = useCallback(
    (cue: number) => {
      const first = paragraphs[cue]?.sentences[0]
      if (!first) return
      setReading(first.index)
      const target = pageOf(pages, first.index)
      const start = pages[target]?.start
      if (target !== pageIndex && start !== undefined) void showPage(target)
    },
    [pageIndex, pages, paragraphs, showPage],
  )

  if (!page) {
    return (
      <main className="page">
        <h1>{lesson.title}</h1>
        <p>This lesson has no text yet.</p>
        {hasRecording && (
          <a className="button primary" href={`#/subtitles/${lesson.id}`}>
            <Icon name="captions" />
            Make subtitles
          </a>
        )}
      </main>
    )
  }

  const tokens = (selection && words(selection.sentence)) || []
  const isLast = pageIndex + 1 === pages.length
  const playing = reading !== null

  return (
    <main className={`reader ${selected ? 'has-panel' : ''}`} ref={top}>
      <header className="reader-head">
        <a className="round quiet" href="#/library" aria-label="Back to the library">
          <Icon name="back" />
        </a>
        <h1 lang={lang}>{lesson.title}</h1>
        <div className="reader-tools">
          {hasVideo && (
            <a className="button" href={`#/watch/${lesson.id}`}>
              <Icon name="video" />
              Watch
            </a>
          )}
          <HeadMenu
            label="Reader options"
            button={<span className="options-a">Aa</span>}
            open={menu === 'options'}
            onOpen={showOptions}
          >
            <ReaderOptions />
          </HeadMenu>
          {!hasRecording && (
            <button type="button" className="listen" onClick={toggleReading}>
              <Icon name={playing ? 'pause' : 'play'} />
              {playing ? 'Pause' : 'Listen'}
            </button>
          )}
        </div>
      </header>

      <div className="reader-body">
        <article className="sheet">
          <span className="fold" aria-hidden="true" />
          <Counts counts={counts} />
          <WordArea
            sentences={sentences}
            lang={lang}
            vocabulary={vocabulary}
            selection={selection}
            onSelect={setSelection}
            style={{ fontSize: settings.textSize }}
          >
            {page.paragraphs.map((paragraph) => (
              <p key={paragraph.index}>
                {paragraph.sentences.map((sentence, i) => (
                  <SentenceText
                    key={sentence.index}
                    sentence={sentence}
                    first={i === 0}
                    vocabulary={vocabulary}
                    from={selection?.sentence === sentence.index ? selection.from : -1}
                    to={selection?.sentence === sentence.index ? selection.to : -1}
                    reading={reading === sentence.index}
                  />
                ))}
              </p>
            ))}
          </WordArea>
          <footer className="turn">
            <button
              type="button"
              className="quiet"
              disabled={pageIndex === 0}
              onClick={() => {
                stopSpeaking()
                setReading(null)
                void showPage(pageIndex - 1)
              }}
            >
              <Icon name="back" />
              Back
            </button>
            <span className="hint">
              Page {pageIndex + 1} of {pages.length}
            </span>
            {newWords.length > 0 && (
              <button type="button" onClick={() => turnPage(true).catch(toastError)}>
                I know the other {newWords.length}, {isLast ? 'finish' : 'next page'}
              </button>
            )}
            <button
              type="button"
              className="primary"
              onClick={() => turnPage(false).catch(toastError)}
            >
              {isLast ? 'Finish' : 'Next page'}
            </button>
          </footer>
        </article>

        {selected && selection ? (
          <WordPanel
            selected={selected}
            onClose={() => setSelection(null)}
            onExtend={extend}
            canExtend={{
              grow: selection.to !== tokens.at(-1),
              shrink: selection.to > selection.from,
            }}
          />
        ) : (
          <Legend newWords={newWords.length} />
        )}
      </div>

      {hasRecording && (
        <Recorder
          ref={recorder}
          lessonId={lesson.id}
          cues={lesson.cues}
          onCue={onCue}
          onPlaying={setRecordingPlays}
        />
      )}
    </main>
  )
}

/** The different words of the whole lesson, by how well they are known. */
function Counts({ counts }: { counts: WordCounts }) {
  return (
    <dl className="counts" aria-label="Words in this lesson">
      <div className="count-known">
        <dt>Known</dt>
        <dd>{counts.known.toLocaleString()}</dd>
      </div>
      <div className="count-seen" title="Saved, and not known yet">
        <dt>Seen</dt>
        <dd>{counts.seen.toLocaleString()}</dd>
      </div>
      <div className="count-unknown" title="Never saved">
        <dt>Unknown</dt>
        <dd>{counts.unknown.toLocaleString()}</dd>
      </div>
    </dl>
  )
}

function Legend({ newWords }: { newWords: number }) {
  return (
    <aside className="panel legend" aria-label="How this page works">
      <h2>{newWords === 0 ? 'No new words here' : `${newWords} new on this page`}</h2>
      <p>Tap a word to see what it means and save it.</p>
      <ul>
        <li>
          <span className="word new">word</span> You haven't met it here before
        </li>
        <li>
          <span className="word s1">word</span> You're learning it, and it fades as you go
        </li>
        <li>
          <span className="word">word</span> You know it
        </li>
      </ul>
      <p className="hint keys">
        <kbd>←</kbd> <kbd>→</kbd> move between words, <kbd>Shift</kbd> adds a word to make a phrase.{' '}
        <kbd>N</kbd> next new word. <kbd>1</kbd> to <kbd>4</kbd> how well you know it, <kbd>K</kbd>{' '}
        known, <kbd>X</kbd> ignore. <kbd>S</kbd> say it, <kbd>P</kbd> play. <kbd>[</kbd>{' '}
        <kbd>]</kbd> turn pages.
      </p>
    </aside>
  )
}
