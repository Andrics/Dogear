import { useLiveQuery } from 'dexie-react-hooks'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { setBackHandler } from '../back'
import { Icon } from '../components/Icon'
import { Recorder, type RecorderHandle } from '../components/Recorder'
import { toast, toastError } from '../components/Toast'
import { type Selected, WordPanel } from '../components/WordPanel'
import { db, type Lesson } from '../db'
import { language } from '../lib/languages'
import { newTerm, type Status, type Term, termId, withStatus } from '../lib/terms'
import { findPhrases, pageOf, paginate, parseText, type Sentence } from '../lib/text'
import { go } from '../router'
import { speak, stopSpeaking } from '../speech'
import {
  count,
  getVocabulary,
  markKnown,
  markOpened,
  saveTerm,
  undoMarkKnown,
  updateLesson,
  updateSettings,
  useSettings,
  useVocabulary,
  type Vocabulary,
} from '../store'

/** A run of words in one sentence. Token positions, both included. */
interface Selection {
  sentence: number
  from: number
  to: number
}

export function Reader({ id }: { id: string }) {
  const lesson = useLiveQuery(async () => (await db.lessons.get(id)) ?? null, [id])
  const vocabulary = useVocabulary()
  const settings = useSettings()

  useEffect(() => {
    if (!lesson) return
    // A link can lead to a lesson in another language.
    if (lesson.lang !== settings.lang) updateSettings({ lang: lesson.lang }).catch(toastError)
  }, [lesson, settings.lang])

  if (lesson === undefined) return null
  if (lesson === null) {
    return (
      <main className="page">
        <h1>This lesson is gone</h1>
        <p>It may have been deleted.</p>
        <a className="button" href="#/library">
          Go to the library
        </a>
      </main>
    )
  }
  if (vocabulary.lang !== lesson.lang) return null
  return <LessonReader key={id} lesson={lesson} vocabulary={vocabulary} />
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
  const [reading, setReading] = useState<number | null>(null)
  const recorder = useRef<RecorderHandle>(null)
  const top = useRef<HTMLDivElement>(null)
  const hasRecording = useLiveQuery(
    async () => (await db.recordings.where('lessonId').equals(lesson.id).count()) > 0,
    [lesson.id],
  )

  useEffect(() => {
    markOpened(lesson.id).catch(toastError)
    return stopSpeaking
  }, [lesson.id])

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
    const range = sentence.tokens.slice(selection.from, selection.to + 1)
    const after = sentence.tokens.slice(selection.to + 1)
    const translation = lesson.translations?.[sentence.index]
    return {
      lang,
      text: range.map((t) => t.text).join(''),
      parts: range.flatMap((t) => (t.norm ? [t.norm] : [])),
      sentence,
      after: after.map((t) => t.text).join(''),
      ...(translation && { translation }),
    }
  }, [lang, lesson.translations, selection, sentences])

  const setStatus = (status: Status) => {
    if (!selected) return
    const existing = getVocabulary().all.get(termId(lang, selected.parts))
    const single = selected.parts.length === 1 && lang !== 'de'
    saveTerm(
      existing
        ? withStatus(existing, status)
        : newTerm({
            lang,
            text: single ? (selected.parts[0] as string) : selected.text,
            parts: selected.parts,
            context: selected.sentence.text,
            status,
          }),
    ).catch(toastError)
  }

  useEffect(() => {
    setBackHandler(() => {
      if (!selection) return false
      setSelection(null)
      return true
    })
    return () => setBackHandler(null)
  }, [selection])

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
        <p>This lesson has no text.</p>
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
          <button
            type="button"
            className="round quiet small-a"
            aria-label="Smaller text"
            onClick={() => updateSettings({ textSize: Math.max(15, settings.textSize - 2) })}
          >
            A
          </button>
          <button
            type="button"
            className="round quiet large-a"
            aria-label="Larger text"
            onClick={() => updateSettings({ textSize: Math.min(39, settings.textSize + 2) })}
          >
            A
          </button>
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
          <PageText
            page={page.paragraphs}
            lang={lang}
            textSize={settings.textSize}
            vocabulary={vocabulary}
            selection={selection}
            reading={reading}
            onSelect={setSelection}
          />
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
        <Recorder ref={recorder} lessonId={lesson.id} cues={lesson.cues} onCue={onCue} />
      )}
    </main>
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

interface PageTextProps {
  page: { index: number; sentences: Sentence[] }[]
  lang: string
  textSize: number
  vocabulary: Vocabulary
  selection: Selection | null
  reading: number | null
  onSelect: (selection: Selection) => void
}

function PageText(props: PageTextProps) {
  const { lang, vocabulary, selection, onSelect } = props
  const drag = useRef<{ s: number; t: number; moved: boolean } | null>(null)

  const wordAt = (target: EventTarget) => {
    const el = (target as HTMLElement).closest<HTMLElement>('[data-t]')
    return el && { s: Number(el.dataset.s), t: Number(el.dataset.t) }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the words inside are the controls
    <div
      className="text"
      lang={lang}
      dir={language(lang).rtl ? 'rtl' : 'ltr'}
      style={{ fontSize: props.textSize }}
      onPointerDown={(e) => {
        const word = wordAt(e.target)
        drag.current = word && e.pointerType === 'mouse' ? { ...word, moved: false } : null
      }}
      onPointerOver={(e) => {
        const start = drag.current
        const word = wordAt(e.target)
        if (!start || !(e.buttons & 1) || !word || word.s !== start.s) return
        if (word.t !== start.t) start.moved = true
        if (start.moved) {
          onSelect({
            sentence: word.s,
            from: Math.min(start.t, word.t),
            to: Math.max(start.t, word.t),
          })
        }
      }}
      onClick={(e) => {
        const word = wordAt(e.target)
        const dragged = drag.current?.moved
        drag.current = null
        if (!word || dragged) return
        if (e.shiftKey && selection?.sentence === word.s) {
          onSelect({
            sentence: word.s,
            from: Math.min(selection.from, word.t),
            to: Math.max(selection.to, word.t),
          })
          return
        }
        // The first tap on a word in a saved phrase opens the phrase, the second the word.
        const tokens = props.page
          .flatMap((p) => p.sentences)
          .find((s) => s.index === word.s)?.tokens
        const phrase = findPhrases(tokens ?? [], vocabulary.phrases).find(
          (m) => word.t >= m.start && word.t < m.end,
        )
        const open =
          phrase &&
          selection?.sentence === word.s &&
          selection.from === phrase.start &&
          selection.to === phrase.end - 1
        onSelect(
          phrase && !open
            ? { sentence: word.s, from: phrase.start, to: phrase.end - 1 }
            : { sentence: word.s, from: word.t, to: word.t },
        )
      }}
      onKeyDown={(e) => {
        const word = wordAt(e.target)
        if (!word || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        onSelect({ sentence: word.s, from: word.t, to: word.t })
      }}
    >
      {props.page.map((paragraph) => (
        <p key={paragraph.index}>
          {paragraph.sentences.map((sentence, i) => (
            <SentenceText
              key={sentence.index}
              sentence={sentence}
              first={i === 0}
              vocabulary={vocabulary}
              from={selection?.sentence === sentence.index ? selection.from : -1}
              to={selection?.sentence === sentence.index ? selection.to : -1}
              reading={props.reading === sentence.index}
            />
          ))}
        </p>
      ))}
    </div>
  )
}

function wordClass(term: Term | undefined): string {
  if (!term) return 'word new'
  return term.status >= 1 && term.status <= 4 ? `word s${term.status}` : 'word'
}

const SentenceText = memo(function SentenceText(props: {
  sentence: Sentence
  first: boolean
  vocabulary: Vocabulary
  from: number
  to: number
  reading: boolean
}) {
  const { sentence, vocabulary, from, to } = props
  const { tokens } = sentence
  const phrases = findPhrases(tokens, vocabulary.phrases)

  const render = (start: number, end: number) =>
    tokens.slice(start, end).map((token, offset) => {
      const i = start + offset
      const isSelected = i >= from && i <= to
      if (!token.norm) {
        return (
          <span key={i} className={isSelected ? 'selected' : undefined}>
            {token.text}
          </span>
        )
      }
      const term = vocabulary.words.get(token.norm)
      return (
        // biome-ignore lint/a11y/useSemanticElements: buttons can't wrap across lines like text
        <span
          key={i}
          role="button"
          tabIndex={i === from || (from === -1 && props.first && i === 0) ? 0 : -1}
          className={`${wordClass(term)}${isSelected ? ' selected' : ''}`}
          data-s={sentence.index}
          data-t={i}
          title={term?.meaning || undefined}
        >
          {token.text}
        </span>
      )
    })

  const out: React.ReactNode[] = []
  let at = 0
  for (const { start, end, phrase } of phrases) {
    out.push(...render(at, start))
    const learning = phrase.status >= 1 && phrase.status <= 4
    out.push(
      <span
        key={`phrase-${start}`}
        className={learning ? 'phrase learning' : 'phrase'}
        title={phrase.meaning || undefined}
      >
        {render(start, end)}
      </span>,
    )
    at = end
  }
  out.push(...render(at, tokens.length))
  return <span className={props.reading ? 'sentence reading' : 'sentence'}>{out}</span>
})
