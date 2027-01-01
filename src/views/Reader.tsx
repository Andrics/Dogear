import { useLiveQuery } from 'dexie-react-hooks'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { setBackHandler } from '../back'
import { AudioRoom } from '../components/AudioRoom'
import { Bookmarks } from '../components/Bookmarks'
import { HeadMenu } from '../components/HeadMenu'
import { Icon } from '../components/Icon'
import {
  type SelectedBy,
  type Selection,
  SentenceText,
  selectedIn,
  selectedTokens,
  setStage,
  useRefit,
  WordArea,
} from '../components/LessonText'
import { LessonTitle } from '../components/LessonTitle'
import { AudioElsewhere } from '../components/MediaSync'
import { MiniPlayer } from '../components/MiniPlayer'
import { Outdated } from '../components/Outdated'
import { Popup } from '../components/Popup'
import { ReaderOptions } from '../components/ReaderOptions'
import { Recorder, type RecorderHandle } from '../components/Recorder'
import { StoryCredit } from '../components/StoryCredit'
import { toast, toastError } from '../components/Toast'
import { WithLesson } from '../components/WithLesson'
import { type Selected, WordPanel } from '../components/WordPanel'
import { db, type Lesson } from '../db'
import { bookmarksOf } from '../lib/bookmarks'
import { runOn } from '../lib/books'
import { language } from '../lib/languages'
import type { Status } from '../lib/terms'
import { joinSentences, pageOf, paginate, parseText, runsOn } from '../lib/text'
import { useLook, useShown } from '../look'
import { usePageDrag } from '../pagedrag'
import { go } from '../router'
import { speak, stopSpeaking } from '../speech'
import {
  count,
  getVocabulary,
  markKnown,
  markOpened,
  setBookmark,
  undoMarkKnown,
  updatePlace,
  useSettings,
  type Vocabulary,
} from '../store'
import { useStudyTime } from '../studytime'

/** Another device may replace the text while it's open. Everything selected in it is gone then. */
const contentKey = (lesson: Lesson) => `${lesson.id} ${lesson.edition?.mark}`

export function Reader({ id }: { id: string }) {
  return (
    <WithLesson id={id} split>
      {(lesson, vocabulary) => (
        <LessonReader key={contentKey(lesson)} lesson={lesson} vocabulary={vocabulary} />
      )}
    </WithLesson>
  )
}

function LessonReader({ lesson, vocabulary }: { lesson: Lesson; vocabulary: Vocabulary }) {
  const settings = useSettings()
  const { lang, text } = lesson
  const look = useLook(lang)
  const shown = useShown(lang)
  /** Places are only stored while the lesson still has this text. */
  const seen = useMemo(() => ({ id: lesson.id, text }), [lesson.id, text])
  const { cuts } = vocabulary
  // biome-ignore lint/correctness/useExhaustiveDependencies: corrections change the words
  const paragraphs = useMemo(() => parseText(text, lang), [text, lang, cuts])
  const pages = useMemo(() => paginate(paragraphs), [paragraphs])
  const pageIndex = pageOf(pages, lesson.position)
  const page = pages[pageIndex]
  /** Every sentence of the lesson, by its index. */
  const all = useMemo(() => paragraphs.flatMap((p) => p.sentences), [paragraphs])
  const everywhere = useMemo(() => new Map(all.map((s) => [s.index, s])), [all])
  /** The paragraph that each sentence is in. */
  const lines = useMemo(
    () => new Map(paragraphs.flatMap((p) => p.sentences.map((s) => [s.index, p.index]))),
    [paragraphs],
  )
  const sentences = useMemo(
    () => new Map(page?.paragraphs.flatMap((p) => p.sentences.map((s) => [s.index, s])) ?? []),
    [page],
  )

  const [selection, setSelection] = useState<Selection | null>(null)
  const [highlighting, setHighlighting] = useState(false)
  /** Where a highlight started that goes on from the page before. The next one adds to it. */
  const [carried, setCarried] = useState<{ sentence: number; from: number } | null>(null)
  const [menu, setMenu] = useState<'options' | 'bookmarks' | null>(null)
  const showOptions = useCallback((open: boolean) => setMenu(open ? 'options' : null), [])
  /** Sentence that a new bookmark would be at. */
  const [place, setPlace] = useState(0)
  /** Sentence to bring into view once its page is shown. */
  const [target, setTarget] = useState<number | null>(null)
  /** Offers the way back to the latest bookmark, until reading goes on without it. */
  const [offer, setOffer] = useState(true)
  const [reading, setReading] = useState<number | null>(null)
  const [recordingPlays, setRecordingPlays] = useState(false)
  const recorder = useRef<RecorderHandle>(null)
  /** Audio mode: the text moves along with the recording, above a player with every control. */
  const [listeningRoom, setListeningRoom] = useState(false)
  /** Set when opening a word paused the recording, so that closing it plays on. */
  const resume = useRef(false)
  /** The sentence that reading aloud stopped at. */
  const heard = useRef(-1)
  const top = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLElement>(null)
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

  // The text used to be split into sentences differently, and places in it are counted in
  // sentences. This is not an edit, so it never outweighs reading elsewhere.
  useEffect(() => {
    const before = lesson.sentences
    if (before === all.length || before === 0) return
    const move = (place: number) => Math.round((place / before) * all.length)
    db.lessons
      .where('id')
      .equals(lesson.id)
      .and((now) => now.text === text && now.sentences === before)
      .modify({
        sentences: all.length,
        position: move(lesson.position),
        furthest: move(lesson.furthest),
        ...(lesson.bookmarks && {
          bookmarks: lesson.bookmarks.map((b) => ({ ...b, sentence: move(b.sentence) })),
        }),
      })
      .catch(toastError)
  }, [all, lesson, text])

  const newWords = useMemo(() => {
    const found = new Set<string>()
    for (const s of sentences.values()) {
      for (const t of s.tokens) if (t.norm && !vocabulary.words.has(t.norm)) found.add(t.norm)
    }
    return [...found]
  }, [sentences, vocabulary])

  const showPage = useCallback(
    async (index: number, selected: Selection | null = null) => {
      const next = pages[index]
      if (!next) return
      setOffer(false)
      setSelection(selected)
      setCarried(null)
      if (!(await updatePlace(seen, { position: next.start }))) return
      top.current?.scrollIntoView({ block: 'start' })
    },
    [pages, seen],
  )

  /** Counts the page as read. Reading it again later adds nothing. */
  const finishPage = useCallback(
    async (index: number) => {
      const done = pages[index]
      if (!done) return
      let furthest = 0
      const further = await updatePlace(seen, (now) => {
        furthest = now.furthest
        return done.end > furthest ? { furthest: done.end } : null
      })
      if (!further) return
      const words = done.paragraphs
        .flatMap((p) => p.sentences)
        .filter((s) => s.index >= furthest)
        .reduce((n, s) => n + s.words, 0)
      await count(lang, 'read', words)
    },
    [lang, pages, seen],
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
      await updatePlace(seen, { finishedAt: Date.now(), position: 0 })
      if (!markRest || newWords.length === 0) toast('Lesson finished')
      go('library')
    }
  }

  // Pages of a language written from the right turn the other way.
  const onward = language(lang).rtl ? -1 : 1
  const dragging = usePageDrag({
    sheet,
    page: pageIndex,
    canTurn: (side) => pages[pageIndex + side * onward] !== undefined,
    onTurn: async (side) => {
      if (side === onward) return turnPage(false).catch(toastError)
      stopSpeaking()
      setReading(null)
      await showPage(pageIndex - 1).catch(toastError)
    },
  })

  const bookmarks = useMemo(() => bookmarksOf(lesson), [lesson])
  const bookmarked = useMemo(() => new Set(bookmarks.map((b) => b.sentence)), [bookmarks])
  const latest = bookmarks.toSorted((a, b) => b.at - a.at)[0]?.sentence

  /** The selected sentence, or else the first one that can be seen. */
  const currentPlace = () => {
    if (selection) return selection.sentence
    const top = document.querySelector('.reader-head')?.getBoundingClientRect().bottom ?? 0
    const seen = [...document.querySelectorAll<HTMLElement>('.reader .text .word')].find(
      (el) => el.getBoundingClientRect().top >= top,
    )
    return Number(seen?.dataset.s ?? page?.start ?? 0)
  }

  const showBookmarks = (open: boolean) => {
    if (open) setPlace(currentPlace())
    setMenu(open ? 'bookmarks' : null)
  }

  const markedLines = useMemo(
    () => bookmarks.flatMap((b) => lines.get(b.sentence) ?? []),
    [bookmarks, lines],
  )

  const changeBookmark = (sentence: number, on: boolean) => {
    setOffer(false)
    setBookmark(seen, sentence, on).catch(toastError)
  }

  /** Marks the line being spoken in audio mode, or takes that away. */
  const markSpoken = () => {
    const sentence = reading ?? lesson.position
    changeBookmark(sentence, !bookmarked.has(sentence))
  }

  const openBookmark = (sentence: number) => {
    stopSpeaking()
    setReading(null)
    setMenu(null)
    setOffer(false)
    showPage(pageOf(pages, sentence))
      .then(() => setTarget(sentence))
      .catch(toastError)
  }

  useEffect(() => {
    if (target === null || listeningRoom || !page || target < page.start || target >= page.end)
      return
    document
      .querySelector(`.reader .text [data-s="${target}"]`)
      ?.scrollIntoView({ block: 'center' })
    setTarget(null)
  }, [listeningRoom, page, target])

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
            heard.current = s.index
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
      heard.current = -1
    },
    [finishPage, lang, pages, settings.speechRate, showPage],
  )

  const toggleReading = () => {
    if (hasRecording) recorder.current?.toggle()
    else if (reading !== null) {
      stopSpeaking()
      setReading(null)
    } else {
      const here = sentences.has(heard.current) ? heard.current : page?.start
      void readAloud(selection?.sentence ?? here ?? 0)
    }
  }

  /** Reads the sentence before or after this one aloud. */
  const readBeside = async (by: 1 | -1) => {
    const from = reading ?? (sentences.has(heard.current) ? heard.current : (page?.start ?? 0))
    const to = Math.max(0, Math.min(all.length - 1, from + by))
    const index = pageOf(pages, to)
    if (index !== pageIndex) {
      stopSpeaking()
      await showPage(index)
    }
    await readAloud(to)
  }

  const words = useCallback(
    (sentence: number) =>
      sentences.get(sentence)?.tokens.flatMap((t, i) => (t.norm ? [i] : [])) ?? [],
    [sentences],
  )

  /** Two pieces of one sentence that was spread over several lines. */
  const joined = useCallback(
    (a: number, b: number) => all.slice(Math.min(a, b), Math.max(a, b)).every(runsOn),
    [all],
  )

  /** The selection with one word more or less at its end, or null when there is none. */
  const extended = (by: 1 | -1): Selection | null => {
    if (!selection) return null
    const { sentence, from, until = sentence } = selection
    for (let s = until; all[s] && s >= sentence && joined(s, until); s += by) {
      const found = (all[s]?.tokens ?? []).flatMap((t, i) => (t.norm ? [i] : []))
      const to =
        s !== until
          ? found.at(by === 1 ? 0 : -1)
          : by === 1
            ? found.find((t) => t > selection.to)
            : found.findLast((t) => t < selection.to)
      if (to === undefined) continue
      if (s === sentence && to < from) return null
      return { sentence, from, to, ...(s !== sentence && { until: s }) }
    }
    return null
  }

  /** Shows the next page with the selection still in place. */
  const carryOn = async (next: Selection) => {
    await finishPage(pageIndex)
    await showPage(pageIndex + 1, next)
  }

  const extend = (by: 1 | -1) => {
    const next = extended(by)
    if (!next) return
    if (!listeningRoom && page && (next.until ?? next.sentence) >= page.end)
      carryOn(next).catch(toastError)
    else setSelection(next)
  }

  const select = (chosen: Selection, by: SelectedBy) => {
    const until = chosen.until ?? chosen.sentence
    const adds =
      !!selection &&
      !!carried &&
      chosen.sentence > carried.sentence &&
      joined(carried.sentence, until)
    const next = adds ? { ...carried, to: chosen.to, until } : chosen
    setSelection(next)
    setHighlighting(by === 'highlight')
    if (by === 'highlight') return !adds
    setCarried(null)
    // The highlight reached the end of the page in the middle of a sentence.
    const last = page && all[page.end - 1]
    const lastWord = last?.tokens.findLastIndex((t) => t.norm)
    const following = all[page?.end ?? 0]
    const first = following?.tokens.findIndex((t) => t.norm) ?? -1
    if (by === 'highlighted' && following && first >= 0 && runsOn(last)) {
      if (until === last?.index && next.to === lastWord) {
        const { sentence, from } = next
        carryOn({ sentence, from, to: first, until: following.index })
          .then(() => setCarried({ sentence, from }))
          .catch(toastError)
      }
    }
    return !adds
  }

  /** The same in audio mode, where the text has no pages and waits while a word is open. */
  const selectHeard = useCallback((chosen: Selection, by: SelectedBy) => {
    if (recorder.current?.pause()) resume.current = true
    setSelection(chosen)
    setHighlighting(by === 'highlight')
  }, [])

  const closeWord = useCallback(() => {
    setSelection(null)
    setHighlighting(false)
    if (resume.current) recorder.current?.play()
    resume.current = false
  }, [])

  const refit = useRefit(vocabulary, setSelection, () => {
    setCarried(null)
    closeWord()
  })

  const spoken = reading === null ? -1 : (lines.get(reading) ?? -1)
  const readingLine = lines.get(lesson.position) ?? 0

  const enterRoom = () => {
    setSelection(null)
    setMenu(null)
    setListeningRoom(true)
  }

  const leaveRoom = useCallback(() => {
    closeWord()
    setListeningRoom(false)
    setTarget(reading ?? lesson.position)
  }, [closeWord, lesson.position, reading])

  const move = (by: 1 | -1, onlyNew = false) => {
    const all = [...sentences.keys()].flatMap((s) => words(s).map((t) => ({ s, t })))
    let at = selection
      ? all.findIndex((w) =>
          by === 1
            ? w.s === (selection.until ?? selection.sentence) && w.t === selection.to
            : w.s === selection.sentence && w.t === selection.from,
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
    if (!selection) return null
    const parts = all.slice(selection.sentence, (selection.until ?? selection.sentence) + 1)
    const last = parts.at(-1)
    if (!last) return null
    const whole = joinSentences(parts, lang)
    const to = whole.tokens.length - last.tokens.length + selection.to
    const translations = parts.map((s) => lesson.translations?.[s.index])
    const translation = translations.every(Boolean) ? translations.join(' ') : undefined
    return selectedIn(whole, { ...selection, to }, lang, translation)
  }, [all, lang, lesson.translations, selection])

  const setStatus = (status: Status) => {
    if (selected) setStage(selected, status)
  }

  useEffect(() => {
    setBackHandler(() => {
      if (menu) setMenu(null)
      else if (selection) closeWord()
      else if (listeningRoom) leaveRoom()
      else return false
      return true
    })
    return () => setBackHandler(null)
  }, [closeWord, leaveRoom, listeningRoom, menu, selection])

  // Rebuilt on every render on purpose, so it always sees the current page and selection. In a
  // layout effect, because a key pressed right after the page appears would be lost otherwise.
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (target.closest('input, textarea, select, dialog')) return
      const key = e.key.toLowerCase()
      if (listeningRoom && !selection) {
        // Buttons and words have their own use for the space bar.
        if (key === ' ' && target.closest('button, a, [role="button"]')) return
        const player = recorder.current
        if (key === ' ' || key === 'p') player?.toggle()
        else if (key === 'arrowleft') player?.skip(-5)
        else if (key === 'arrowright') player?.skip(5)
        else if (key === 'arrowup') player?.beside(-1)
        else if (key === 'arrowdown') player?.beside(1)
        else if (key === 'r') player?.repeat()
        else if (key === 'b') markSpoken()
        else if (key === 'escape') leaveRoom()
        else return
        e.preventDefault()
        return
      }
      const rtl = language(lang).rtl ? -1 : 1
      if (key === 'arrowright' || key === 'arrowleft') {
        const by = ((key === 'arrowright' ? 1 : -1) * rtl) as 1 | -1
        if (e.shiftKey) extend(by)
        else if (!listeningRoom) move(by)
      } else if (key === 'escape' && listeningRoom) closeWord()
      else if (/^[bnp[\]]$/.test(key) && listeningRoom) return
      else if (key === 'n') move(1, true)
      else if (/^[1-4]$/.test(key)) setStatus(Number(key) as Status)
      else if (key === 'k') setStatus(5)
      else if (key === 'x') setStatus(0)
      else if (key === 's' && selected) {
        speak(selected.text, lang, settings.speechRate).catch(toastError)
      } else if (key === 'b') {
        const sentence = currentPlace()
        changeBookmark(sentence, !bookmarked.has(sentence))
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
    if (!selection || highlighting || listeningRoom) return
    document
      .querySelector(`[data-s="${selection.sentence}"][data-t="${selection.from}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [highlighting, listeningRoom, selection])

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

  const isLast = pageIndex + 1 === pages.length

  return (
    <main
      className={
        listeningRoom
          ? 'reader audio-mode'
          : `reader ${selected ? 'has-panel' : ''} ${highlighting ? 'highlighting' : ''}`
      }
      ref={top}
      onPointerDown={(e) => {
        const at = e.target as HTMLElement
        if (listeningRoom && selection && !at.closest('.popup, [data-t], button, a, input, select'))
          closeWord()
      }}
    >
      {listeningRoom ? (
        <>
          <AudioRoom
            lesson={lesson}
            paragraphs={paragraphs}
            sentences={everywhere}
            vocabulary={vocabulary}
            selection={selection}
            line={spoken}
            start={readingLine}
            bookmarked={bookmarked.has(reading ?? lesson.position)}
            onBookmark={markSpoken}
            onSelect={selectHeard}
            onCancel={closeWord}
            onClose={leaveRoom}
          />
          {selected && selection && !highlighting && (
            <Popup
              key={`${selection.sentence} ${selection.from} ${selection.to}`}
              anchor=".text .selected"
            >
              <WordPanel
                selected={selected}
                onClose={closeWord}
                onExtend={extend}
                canExtend={{ grow: extended(1) !== null, shrink: extended(-1) !== null }}
                onFixed={refit}
              />
            </Popup>
          )}
        </>
      ) : (
        <>
          <header className="reader-head">
            <a className="round quiet" href="#/library" aria-label="Back to the library">
              <Icon name="back" />
            </a>
            {pages.length > 1 ? (
              <span className="reader-place" aria-hidden="true">
                <i style={{ width: `${(100 * (pageIndex + 1)) / pages.length}%` }} />
              </span>
            ) : (
              <span className="reader-place none" />
            )}
            <div className="reader-tools">
              {hasVideo && (
                <a className="button soft" href={`#/watch/${lesson.id}`}>
                  <Icon name="video" />
                  Watch
                </a>
              )}
              <HeadMenu
                label="Bookmarks"
                button={<Icon name="bookmark" />}
                open={menu === 'bookmarks'}
                onOpen={showBookmarks}
              >
                <Bookmarks
                  bookmarks={bookmarks}
                  sentences={all}
                  lang={lang}
                  place={place}
                  pageOf={(sentence) => pageOf(pages, sentence)}
                  onSet={changeBookmark}
                  onOpen={openBookmark}
                />
              </HeadMenu>
              <HeadMenu
                label="Reader options"
                button={<Icon name="gear" />}
                open={menu === 'options'}
                onOpen={showOptions}
              >
                <ReaderOptions
                  lang={lang}
                  subtitles={hasRecording ? { id: lesson.id, made: !!lesson.cues } : undefined}
                />
              </HeadMenu>
            </div>
          </header>

          <Outdated lessonId={lesson.id} kind="audio" />
          {hasRecording === false && hasVideo === false && <AudioElsewhere lessonId={lesson.id} />}
          <div className="reader-body">
            <article className="sheet" ref={sheet} {...dragging.handlers}>
              <span className="fold" aria-hidden="true" />
              {pageIndex === 0 ? (
                <LessonTitle lesson={lesson} />
              ) : (
                <h1 className="sr-only" lang={lang}>
                  {shown(lesson.title)}
                </h1>
              )}
              {offer && latest !== undefined && (
                <button type="button" className="to-bookmark" onClick={() => openBookmark(latest)}>
                  <Icon name="bookmark" />
                  <span>
                    Go to your {bookmarks.length > 1 && 'latest '}bookmark on page{' '}
                    {pageOf(pages, latest) + 1}
                    <small lang={lang}>{shown(all[latest]?.text ?? '')}</small>
                  </span>
                </button>
              )}
              <WordArea
                sentences={sentences}
                lang={lang}
                vocabulary={vocabulary}
                selection={selection}
                onSelect={select}
                onCancel={() => {
                  setHighlighting(false)
                  setSelection(null)
                }}
                joined={joined}
                touch
                busy={dragging.turning}
                style={{ fontSize: settings.textSize }}
              >
                {runOn(page.paragraphs, lesson.starts).map((lines) => (
                  <p key={lines[0]?.index}>
                    {lines.map((paragraph, n) => (
                      <Fragment key={paragraph.index}>
                        {n > 0 && !language(lang).unspaced && ' '}
                        {paragraph.sentences.map((sentence, i) => (
                          <SentenceText
                            key={sentence.index}
                            sentence={sentence}
                            first={i === 0}
                            vocabulary={vocabulary}
                            {...selectedTokens(selection, sentence)}
                            reading={
                              hasRecording ? spoken === paragraph.index : reading === sentence.index
                            }
                            bookmarked={bookmarked.has(sentence.index)}
                            look={look}
                          />
                        ))}
                      </Fragment>
                    ))}
                  </p>
                ))}
              </WordArea>
              {isLast && lesson.credit && (
                <StoryCredit lessonId={lesson.id} credit={lesson.credit} />
              )}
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
                  grow: extended(1) !== null,
                  shrink: extended(-1) !== null,
                }}
                onFixed={refit}
              />
            ) : (
              <Legend newWords={newWords.length} />
            )}
          </div>
        </>
      )}

      {hasRecording === false && !listeningRoom && (
        <MiniPlayer
          playing={reading !== null}
          onToggle={toggleReading}
          back={{
            label: 'Previous sentence',
            icon: 'previousLine',
            run: () => readBeside(-1).catch(toastError),
          }}
          forward={{
            label: 'Next sentence',
            icon: 'nextLine',
            run: () => readBeside(1).catch(toastError),
          }}
        />
      )}
      {hasRecording && (
        <Recorder
          ref={recorder}
          lessonId={lesson.id}
          cues={lesson.cues}
          paragraphs={paragraphs}
          start={readingLine}
          marked={markedLines}
          large={listeningRoom}
          onLarge={enterRoom}
          onCue={onCue}
          onPlaying={setRecordingPlays}
        />
      )}
    </main>
  )
}

function Legend({ newWords }: { newWords: number }) {
  return (
    <aside className="panel legend" aria-label="How this page works">
      <h2>{newWords === 0 ? 'No new words here' : `${newWords} new on this page`}</h2>
      <p>Tap a word to see what it means and save it.</p>
      <p className="by-touch">
        Drag the page sideways to turn it. To select several words, hold the first one for a moment,
        then drag.
      </p>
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
        known, <kbd>X</kbd> ignore. <kbd>S</kbd> say it, <kbd>P</kbd> play. <kbd>B</kbd> bookmark.{' '}
        <kbd>[</kbd> <kbd>]</kbd> turn pages.
      </p>
    </aside>
  )
}
