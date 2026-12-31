import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { setBackHandler } from '../back'
import { Icon } from '../components/Icon'
import {
  type SelectedBy,
  type Selection,
  selectedIn,
  setStage,
  useRefit,
  WordArea,
} from '../components/LessonText'
import { LessonTitle } from '../components/LessonTitle'
import { Line } from '../components/Line'
import { Outdated } from '../components/Outdated'
import { Popup } from '../components/Popup'
import { hasReadings, ReadingsChoice } from '../components/ReadingsChoice'
import { SplitterDownload } from '../components/SplitterDownload'
import { toast, toastError } from '../components/Toast'
import { Speed, Track } from '../components/Track'
import { TranslationPanel } from '../components/TranslationPanel'
import { Missing, useOpened } from '../components/VideoSource'
import { WithLesson } from '../components/WithLesson'
import { WordPanel } from '../components/WordPanel'
import { db, type Lesson, type Video } from '../db'
import { clock, cueAt, cueBeside } from '../lib/cues'
import { importFile } from '../lib/importers'
import { language } from '../lib/languages'
import type { Status } from '../lib/terms'
import { type Paragraph, parseText, type Sentence, sizeOf } from '../lib/text'
import { useLook, useShown } from '../look'
import { accept } from '../platform'
import { setSpeed } from '../smoothspeed'
import { stopSpeaking } from '../speech'
import {
  count,
  markOpened,
  updatePlace,
  updateSettings,
  useSettings,
  type Vocabulary,
} from '../store'
import { useStudyTime } from '../studytime'
import { swap } from '../swap'
import { fillScreen } from '../videos'

export function Watch({ id }: { id: string }) {
  const video = useLiveQuery(async () => (await db.videos.get(id)) ?? null, [id])
  if (video === undefined) return null
  return (
    <WithLesson id={id} split>
      {(lesson, vocabulary) => (
        <Player
          key={`${id} ${video?.copy} ${video?.chosenAt} ${lesson.edition?.mark}`}
          lesson={lesson}
          vocabulary={vocabulary}
          video={video}
        />
      )}
    </WithLesson>
  )
}

const HIDE_AFTER = 3000
const SAVE_EVERY = 30_000

function Player(props: { lesson: Lesson; vocabulary: Vocabulary; video: Video | null }) {
  const { lesson, vocabulary, video } = props
  const { lang, text, cues } = lesson
  const shown = useShown(lang)
  const settings = useSettings()
  const { opened, open } = useOpened(lesson.id)
  /** Places are only stored while the lesson still has this text. */
  const seen = useMemo(() => ({ id: lesson.id, text }), [lesson.id, text])
  const { cuts } = vocabulary
  // biome-ignore lint/correctness/useExhaustiveDependencies: corrections change the words
  const paragraphs = useMemo(() => (text ? parseText(text, lang) : []), [text, lang, cuts])
  const sentences = useMemo(
    () => new Map(paragraphs.flatMap((p) => p.sentences.map((s) => [s.index, s] as const))),
    [paragraphs],
  )

  const sizes = useMemo(() => paragraphs.map(sizeOf), [paragraphs])

  const player = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(0)
  const [problem, setProblem] = useState(false)
  /** The line being spoken, and the one the text under the video is at. */
  const [spoken, setSpoken] = useState(-1)
  const [line, setLine] = useState(-1)
  const [full, setFull] = useState(false)
  const [idle, setIdle] = useState(false)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [popup, setPopup] = useState<'word' | 'translation' | null>(null)
  /** Set when opening a popup paused the video, so that closing it plays on. */
  const resume = useRef(false)

  // Looking a word up is part of watching. A video that is just paused isn't.
  useStudyTime(lang, playing || popup ? 'watching' : null, playing)

  // What was watched is kept here and stored now and then, not with every line.
  const watched = useRef({ furthest: lesson.furthest, words: 0, line: -1 })

  const save = useCallback(async () => {
    const el = player.current
    if (!el || el.readyState === 0) return
    const { furthest, words } = watched.current
    watched.current.words = 0
    const time = el.ended ? 0 : el.currentTime
    const at = cues && !el.ended ? cueAt(cues, el.currentTime, true) : -1
    const position = paragraphs[at]?.sentences[0]?.index ?? 0
    // Together, because a place in the text that differs from the one in the video means that
    // reading went on elsewhere.
    await db.transaction('rw', db.videos, db.lessons, async () => {
      await db.videos.update(lesson.id, { time })
      await updatePlace(seen, (now) =>
        now.position !== position || now.furthest < furthest
          ? { position, furthest: Math.max(now.furthest, furthest) }
          : null,
      )
    })
    await count(lang, 'read', words)
  }, [cues, lang, lesson.id, paragraphs, seen])

  // Runs while the player is still there, unlike the end of an ordinary effect.
  useLayoutEffect(
    () => () => {
      save().catch(toastError)
    },
    [save],
  )

  useEffect(() => {
    const onHide = () => {
      if (document.hidden) save().catch(toastError)
    }
    document.addEventListener('visibilitychange', onHide)
    const timer = setInterval(() => {
      if (player.current?.paused === false) save().catch(toastError)
    }, SAVE_EVERY)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      clearInterval(timer)
    }
  }, [save])

  useEffect(() => {
    markOpened(lesson.id).catch(toastError)
    stopSpeaking()
  }, [lesson.id])

  /** Counts a line that was played, once. */
  const countLine = useCallback(
    (index: number) => {
      const done = paragraphs[index]?.sentences
      const end = (done?.at(-1)?.index ?? -1) + 1
      if (!done || end <= watched.current.furthest) return
      watched.current.furthest = end
      watched.current.words += done.reduce((n, s) => n + s.words, 0)
    },
    [paragraphs],
  )

  const follow = useCallback(
    (now: number) => {
      if (!cues) return
      const at = cueAt(cues, now, true)
      const before = watched.current.line
      if (at !== before) {
        // Only when the video got here by playing. Skipping ahead isn't watching.
        if (at === before + 1 && player.current?.seeking === false) countLine(before)
        watched.current.line = at
      }
      setLine(at)
      setSpoken(cueAt(cues, now))
    },
    [countLine, cues],
  )

  // The video reports its time only four times a second, which is too late for captions.
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const step = () => {
      if (player.current) follow(player.current.currentTime)
      frame = requestAnimationFrame(step)
    }
    step()
    return () => cancelAnimationFrame(frame)
  }, [follow, playing])

  const src = typeof opened === 'object' ? opened?.src : undefined
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new source resets these
  useEffect(() => {
    if (!player.current) return
    setSpeed(player.current, settings.videoRate)
    player.current.volume = settings.videoVolume
  }, [settings.videoRate, settings.videoVolume, src])

  const start = () => {
    const el = player.current
    if (!el || !video) return
    setLength(el.duration)
    // Reading on, or watching on another device, moves the place in the text.
    const at = cues ? cueAt(cues, video.time, true) : -1
    const place = paragraphs.findIndex((p) => p.sentences.some((s) => s.index === lesson.position))
    const moved = cues && lesson.position > 0 && place !== at
    el.currentTime = moved ? Math.max(0, cues[place]?.start ?? 0) : video.time
  }

  const play = () => {
    player.current?.play().catch((error: DOMException) => {
      if (error.name !== 'AbortError') setProblem(true)
    })
  }
  const close = (playOn = true) => {
    setPopup(null)
    setSelection(null)
    if (resume.current && playOn) play()
    resume.current = false
  }
  const refit = useRefit(vocabulary, setSelection, () => popup && close())
  const toggle = () => {
    if (popup) close()
    else if (player.current?.paused) play()
    else player.current?.pause()
  }
  const seek = (to: number) => {
    const el = player.current
    if (!el) return
    if (popup) close()
    el.currentTime = Math.max(0, Math.min(to, el.duration || 0))
  }
  const now = () => player.current?.currentTime ?? 0
  const beside = (by: 1 | -1) => cues && seek(cueBeside(cues, now(), by))
  const replay = () => {
    const from = cues?.[cueAt(cues, now(), true)]?.start
    seek(from ?? now() - 5)
    if (player.current?.paused) play()
  }

  const select = useCallback((next: Selection, by: SelectedBy) => {
    const el = player.current
    if (el && !el.paused) {
      resume.current = true
      el.pause()
    }
    setSelection(next)
    setPopup(by === 'tap' ? 'word' : by === 'highlighted' ? 'translation' : null)
  }, [])

  const fill = useCallback((on: boolean) => {
    const el = player.current
    setFull(on)
    setIdle(false)
    fillScreen(on, !!el && el.videoWidth > el.videoHeight).catch(() => {
      // Without it, the video still fills the window.
    })
  }, [])

  useEffect(() => {
    // Escape and the browser's own ways out.
    const onChange = () => {
      if (!document.fullscreenElement) setFull(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      fillScreen(false, false).catch(() => {})
    }
  }, [])

  // Hides the controls of a filled screen while nothing happens.
  const hiding = useRef<ReturnType<typeof setTimeout>>(undefined)
  const wake = () => {
    setIdle(false)
    clearTimeout(hiding.current)
    hiding.current = setTimeout(() => setIdle(true), HIDE_AFTER)
  }
  useEffect(() => () => clearTimeout(hiding.current), [])

  const sentence = selection && sentences.get(selection.sentence)
  const selected = useMemo(
    () =>
      sentence && selection
        ? selectedIn(sentence, selection, lang, lesson.translations?.[sentence.index] || undefined)
        : null,
    [sentence, selection, lang, lesson.translations],
  )

  // Rebuilt on every render on purpose, so these always see the current state.
  useEffect(() => {
    setBackHandler(() => {
      if (popup) close(false)
      else if (full) fill(false)
      else return false
      return true
    })
    return () => setBackHandler(null)
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (target.closest('input:not([type="range"]), textarea, select, dialog')) return
      const key = e.key.toLowerCase()
      // Buttons and words have their own use for these.
      if (key === ' ' && target.closest('button, a, summary, [role="button"]')) return
      if (key.startsWith('arrow') && target.closest('input')) return
      const stage: Status | undefined =
        key === 'k'
          ? 5
          : key === 'x'
            ? 0
            : /^[1-4]$/.test(key)
              ? (Number(key) as Status)
              : undefined
      if (key === ' ' || key === 'p') toggle()
      else if (key === 'arrowleft') seek(now() - 5)
      else if (key === 'arrowright') seek(now() + 5)
      else if (key === 'arrowup') beside(-1)
      else if (key === 'arrowdown') beside(1)
      else if (key === 'r') replay()
      else if (key === 'f') fill(!full)
      else if (key === 'c') void updateSettings({ captions: !settings.captions })
      else if (key === 'escape' && popup) close()
      else if (key === 'escape' && full) fill(false)
      else if (stage !== undefined && popup === 'word' && selected) setStage(selected, stage)
      else return
      wake()
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const caption = full && settings.captions ? paragraphs[spoken] : undefined
  const paragraphOf = (s: Sentence) => paragraphs.find((p) => p.sentences.includes(s))
  const canPlay = !!src && !problem

  return (
    <main
      className={`watch ${full ? 'full' : ''} ${full && idle && playing ? 'idle' : ''}`}
      onPointerMove={full ? wake : undefined}
      onPointerDown={(e) => {
        if (full) wake()
        const target = e.target as HTMLElement
        if (popup && !target.closest('.popup, [data-t], button, a, input, select, video')) close()
      }}
    >
      <header className="reader-head">
        <a className="round quiet" href="#/library" aria-label="Back to the library">
          <Icon name="back" />
        </a>
        {full ? <h1 lang={lang}>{shown(lesson.title)}</h1> : <span className="reader-place none" />}
        {!full && text && (
          <>
            <a
              className="button soft"
              href={`#/subtitles/${lesson.id}`}
              aria-label={cues ? 'Edit subtitles' : 'Time subtitles'}
            >
              <Icon name="captions" />
              {cues ? 'Edit' : 'Time'}
              <span className="wide">subtitles</span>
            </a>
            <a className="button soft" href={`#/read/${lesson.id}`}>
              <Icon name="words" />
              Read
            </a>
          </>
        )}
      </header>

      {!full && <Outdated lessonId={lesson.id} kind="video" />}
      <div className="stage-area">
        {src && (
          // biome-ignore lint/a11y/useMediaCaption: the captions are made of words that can be tapped
          <video
            ref={player}
            src={src}
            playsInline
            preload="auto"
            aria-label="Video"
            onClick={toggle}
            onLoadedMetadata={start}
            onPlay={() => {
              setPlaying(true)
              if (full) wake()
            }}
            onPause={() => {
              setPlaying(false)
              save().catch(toastError)
            }}
            onEnded={() => {
              countLine(watched.current.line)
              save()
                .then(() => updatePlace(seen, { finishedAt: Date.now() }))
                .catch(toastError)
            }}
            onSeeked={(e) => follow(e.currentTarget.currentTime)}
            onTimeUpdate={(e) => {
              setTime(e.currentTarget.currentTime)
              warnWhenSilent(e.currentTarget)
            }}
            onError={() => setProblem(true)}
          />
        )}
        {!canPlay && opened && (
          <Missing
            lessonId={lesson.id}
            video={video}
            reason={problem ? 'problem' : opened === 'ask' ? 'ask' : 'gone'}
            onOpen={() => {
              setProblem(false)
              open().catch(toastError)
            }}
          />
        )}
        {caption && (
          <div className="caption">
            <WordArea
              touch
              sentences={sentences}
              lang={lang}
              vocabulary={vocabulary}
              selection={selection}
              onSelect={select}
            >
              <Line paragraph={caption} vocabulary={vocabulary} selection={selection} />
            </WordArea>
          </div>
        )}
        {canPlay && (
          <section className="player" aria-label="Video controls">
            <Track time={time} length={length} cues={cues} sizes={sizes} onSeek={seek} />
            <p className="times">
              <span>{clock(time)}</span>
              <span className="of"> / </span>
              <span>{clock(length)}</span>
            </p>
            <div className="player-main">
              {cues && (
                <button
                  type="button"
                  className="round quiet"
                  aria-label="Previous line"
                  title="Previous line"
                  onClick={() => beside(-1)}
                >
                  <Icon name="previousLine" />
                </button>
              )}
              <button
                type="button"
                className="round quiet"
                aria-label={cues ? 'Play this line again' : 'Back 5 seconds'}
                title={cues ? 'Play this line again' : 'Back 5 seconds'}
                onClick={replay}
              >
                <Icon name={cues ? 'replay' : 'back5'} />
              </button>
              <button
                type="button"
                className="leaf"
                aria-label={playing ? 'Pause' : 'Play'}
                onClick={toggle}
              >
                <Icon name={playing ? 'pause' : 'play'} />
              </button>
              {cues ? (
                <button
                  type="button"
                  className="round quiet"
                  aria-label="Next line"
                  title="Next line"
                  onClick={() => beside(1)}
                >
                  <Icon name="nextLine" />
                </button>
              ) : (
                <button
                  type="button"
                  className="round quiet"
                  aria-label="Forward 5 seconds"
                  title="Forward 5 seconds"
                  onClick={() => seek(now() + 5)}
                >
                  <Icon name="forward5" />
                </button>
              )}
            </div>
            <div className="player-more">
              <label className="volume" title="Volume">
                <Icon name="sound" />
                <input
                  type="range"
                  aria-label="Volume"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.videoVolume}
                  onChange={(e) => updateSettings({ videoVolume: Number(e.target.value) })}
                />
              </label>
              <Speed
                value={settings.videoRate}
                onChange={(rate) => updateSettings({ videoRate: rate })}
              />
              {full && cues && (
                <button
                  type="button"
                  className="round quiet"
                  aria-label="Captions"
                  aria-pressed={settings.captions}
                  onClick={() => updateSettings({ captions: !settings.captions })}
                >
                  <Icon name="captions" />
                </button>
              )}
              <button
                type="button"
                className="round quiet"
                aria-label={full ? 'Leave full screen' : 'Full screen'}
                onClick={() => {
                  close(false)
                  fill(!full)
                }}
              >
                <Icon name={full ? 'small' : 'full'} />
              </button>
            </div>
          </section>
        )}
      </div>

      {!full && (
        <Transcript
          lesson={lesson}
          paragraphs={paragraphs}
          sentences={sentences}
          vocabulary={vocabulary}
          selection={selection}
          line={line}
          still={!!popup}
          onSelect={select}
          onSeek={(index) => {
            seek(cues?.[index]?.start ?? 0)
            play()
          }}
        />
      )}

      {popup && selected && sentence && selection && (
        <Popup
          key={`${selection.sentence} ${selection.from} ${selection.to} ${popup}`}
          anchor=".text .selected"
        >
          {popup === 'word' ? (
            <WordPanel
              selected={selected}
              onClose={close}
              onExtend={(by) => {
                const all = sentence.tokens.flatMap((t, i) => (t.norm ? [i] : []))
                const to = all[all.indexOf(selection.to) + by]
                if (to !== undefined && to >= selection.from) setSelection({ ...selection, to })
              }}
              canExtend={{
                grow: sentence.tokens.slice(selection.to + 1).some((t) => t.norm),
                shrink: selection.to > selection.from,
              }}
              onFixed={refit}
            />
          ) : (
            <TranslationPanel
              lang={lang}
              text={selected.text}
              line={(paragraphOf(sentence)?.sentences ?? []).map((s) => s.text).join(' ')}
              onPhrase={() => setPopup('word')}
              onClose={close}
            />
          )}
        </Popup>
      )}
    </main>
  )
}

const warned = new WeakSet<HTMLVideoElement>()

/** Some videos have sound in a form the device can't play, and it says nothing about it. */
function warnWhenSilent(el: HTMLVideoElement) {
  const { webkitAudioDecodedByteCount: heard } = el as { webkitAudioDecodedByteCount?: number }
  if (heard !== 0 || el.currentTime < 4 || el.paused || warned.has(el)) return
  warned.add(el)
  toast('No sound is playing. This video has none, or its sound is of a kind Dogear can’t play.')
}

function Transcript(props: {
  lesson: Lesson
  paragraphs: Paragraph[]
  sentences: Map<number, Sentence>
  vocabulary: Vocabulary
  selection: Selection | null
  line: number
  /** Stays where it is, because a popup points at it. */
  still: boolean
  onSelect: (selection: Selection, by: SelectedBy) => void
  onSeek: (line: number) => void
}) {
  const { lesson, paragraphs, line } = props
  const { followCaptions, textSize } = useSettings()
  const { readings } = useLook(lesson.lang)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!followCaptions || props.still || line === -1) return
    const row = list.current?.querySelector(`[data-line="${line}"]`)
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    row?.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'instant' })
  }, [followCaptions, line, props.still])

  const choice = hasReadings(lesson.lang) && paragraphs.length > 0 && (
    <>
      <ReadingsChoice lang={lesson.lang}>Readings</ReadingsChoice>
      {lesson.lang === 'ja' && readings !== 'none' && <SplitterDownload />}
    </>
  )

  if (paragraphs.length === 0 || !lesson.cues) {
    return (
      <div className="transcript" ref={list}>
        <LessonTitle lesson={lesson} />
        <Untimed lesson={lesson} />
        {choice && <div className="follow">{choice}</div>}
        {paragraphs.length > 0 && <Lines {...props} textSize={textSize} />}
      </div>
    )
  }
  return (
    <>
      <div className="follow">
        <label>
          <input
            type="checkbox"
            checked={followCaptions}
            onChange={(e) => updateSettings({ followCaptions: e.target.checked })}
          />
          Scroll with the video
        </label>
        {choice}
      </div>
      <div className="transcript" ref={list}>
        <LessonTitle lesson={lesson} />
        <Lines {...props} textSize={textSize} />
      </div>
    </>
  )
}

function Lines(props: Parameters<typeof Transcript>[0] & { textSize: number }) {
  const { lesson, paragraphs, selection, vocabulary, line, onSeek } = props
  return (
    <WordArea
      touch
      className="lines"
      sentences={props.sentences}
      lang={lesson.lang}
      vocabulary={vocabulary}
      selection={selection}
      onSelect={props.onSelect}
      style={{ fontSize: Math.min(props.textSize, 24) }}
    >
      {paragraphs.map((paragraph) => {
        const { index } = paragraph
        const cue = lesson.cues?.[index]
        const mine = paragraph.sentences.some((s) => s.index === selection?.sentence)
        return (
          <div
            key={index}
            className="line"
            data-line={index}
            aria-current={index === line ? 'true' : undefined}
          >
            {cue && cue.start >= 0 && (
              <button
                type="button"
                className="quiet"
                dir="ltr"
                lang="en"
                aria-label={`Play from ${clock(cue.start)}`}
                onClick={() => onSeek(index)}
              >
                {clock(cue.start)}
              </button>
            )}
            <p>
              <Line
                paragraph={paragraph}
                vocabulary={vocabulary}
                selection={mine ? selection : null}
              />
            </p>
          </div>
        )
      })}
    </WordArea>
  )
}

/** For a lesson whose text has no timing, or that has no text yet. */
function Untimed({ lesson }: { lesson: Lesson }) {
  const file = useRef<HTMLInputElement>(null)
  const open = async (chosen: File) => {
    const { lessons } = importFile(chosen.name, new Uint8Array(await chosen.arrayBuffer()))
    const [found] = lessons
    if (!found?.cues) throw new Error('This file has no subtitles in it. Open an SRT or VTT file.')
    await swap(lesson, { text: found.text, cues: found.cues })
  }
  return (
    <div className="untimed">
      <p>
        {lesson.text
          ? "This text isn't timed yet, so it can't follow the video. Time it by tapping along, or open a subtitle file instead."
          : `This video has no subtitles yet. Open a file with ${language(lesson.lang).name} subtitles, or make your own.`}
      </p>
      <a className="button primary" href={`#/subtitles/${lesson.id}`}>
        {lesson.text ? 'Time it' : 'Make subtitles'}
      </a>
      <button type="button" onClick={() => file.current?.click()}>
        Open subtitles
      </button>
      <input
        ref={file}
        type="file"
        hidden
        aria-label="Subtitle file"
        accept={accept('.srt,.vtt,application/x-subrip,text/vtt')}
        onChange={(e) => {
          const input = e.currentTarget
          const [chosen] = input.files ?? []
          if (chosen) open(chosen).catch(toastError)
          input.value = ''
        }}
      />
      {lesson.text && (
        <small>The text of a subtitle file replaces this one. Your words are kept.</small>
      )}
    </div>
  )
}
