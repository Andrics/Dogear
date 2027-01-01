import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useState } from 'react'
import { DownloadProgress } from '../components/DownloadProgress'
import { Icon } from '../components/Icon'
import { toast, toastError } from '../components/Toast'
import { megabytes } from '../dictionaries'
import { language } from '../lib/languages'
import { isNative } from '../platform'
import { useSettings } from '../store'
import {
  accept,
  blockedUntil,
  cancelDownload,
  canDownload,
  download,
  forgetVideo,
  hasAccepted,
  hasProgram,
  type Job,
  look,
  needsProgram,
  removeProgram,
  useJob,
} from './download'
import {
  type FoundVideo,
  soundChoices,
  type Track,
  tracksFor,
  videoChoices,
  videoIdIn,
  withSound,
} from './formats'

/** Android serves a video to the app in one piece, which can't be longer than this. */
const LIMIT = isNative ? 2 ** 31 - 1 : Number.POSITIVE_INFINITY

export function YouTube() {
  const { lang } = useSettings()
  const accepted = useLiveQuery(hasAccepted)
  if (accepted === undefined) return null
  return (
    <main className="page narrow youtube">
      <header className="page-head">
        <h1>Download from YouTube</h1>
        <a className="button" href="#/import">
          <Icon name="back" />
          Add something
        </a>
      </header>
      {!canDownload ? (
        <div className="empty">
          <p>
            A web page isn't allowed to do this, so it only works in the Windows and Android apps.
          </p>
        </div>
      ) : accepted ? (
        <Downloader lang={lang} />
      ) : (
        <Disclaimer />
      )}
    </main>
  )
}

function Disclaimer() {
  const [agreed, setAgreed] = useState(false)
  return (
    <section className="disclaimer" aria-label="Before you download">
      <h2>Before you download</h2>
      <p>
        Only download videos that are your own, that have a free license such as Creative Commons,
        or that you otherwise have permission to download.
      </p>
      <ul>
        <li>
          Most videos on YouTube are protected by copyright. Downloading them without permission can
          be against the law where you live.
        </li>
        <li>
          YouTube's terms don't allow downloading either, unless YouTube or the owner has given
          permission.
        </li>
        <li>
          What you download is your own choice and your own responsibility. The people who make
          Dogear don't check it and aren't liable for it.
        </li>
        <li>Dogear has no connection to YouTube or Google.</li>
      </ul>
      <label className="agree">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />I
        have read this, and I'll only download what I'm allowed to
      </label>
      <div className="panel-row">
        <button
          type="button"
          className="primary"
          disabled={!agreed}
          onClick={() => accept().catch(toastError)}
        >
          Continue
        </button>
        <a className="button quiet" href="#/import">
          Cancel
        </a>
      </div>
    </section>
  )
}

/** The moment until which YouTube is left alone. Null while there is no need to. */
function useBlock(): number | null {
  const until = useLiveQuery(blockedUntil)
  const [, passed] = useState(0)
  useEffect(() => {
    if (!until) return
    const timer = setTimeout(() => passed(until), Math.max(0, until - Date.now()) + 500)
    return () => clearTimeout(timer)
  }, [until])
  return until && until > Date.now() ? until : null
}

function Downloader({ lang }: { lang: string }) {
  const job = useJob()
  const blocked = useBlock()
  const [link, setLink] = useState('')
  const [wrong, setWrong] = useState(false)
  const busy = job.stage !== 'idle'

  return (
    <>
      {blocked && <Blocked until={blocked} />}
      {!job.video && (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault()
            const id = videoIdIn(link)
            setWrong(!id)
            if (id) void look(id)
          }}
        >
          <label className="field">
            <span>Link to the video</span>
            <input
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={link}
              placeholder="https://www.youtube.com/watch?v=…"
              onChange={(e) => {
                setLink(e.target.value)
                setWrong(false)
              }}
            />
          </label>
          {wrong && (
            <p className="hint" role="alert">
              This isn't a link to a YouTube video. Playlists and channels can't be downloaded, only
              one video at a time.
            </p>
          )}
          {!busy && (
            <div className="panel-row">
              <button type="submit" className="primary" disabled={!link.trim() || !!blocked}>
                Find the video
              </button>
            </div>
          )}
        </form>
      )}
      {job.video && (
        <Options key={job.video.id} job={job} video={job.video} lang={lang} blocked={!!blocked} />
      )}
      {busy && <Working job={job} />}
      {job.problem && (
        <section className="youtube-problem" role="alert">
          <p>{job.problem.message}</p>
          {job.problem.detail && (
            <details>
              <summary>Details</summary>
              <code>{job.problem.detail}</code>
            </details>
          )}
        </section>
      )}
      <Program busy={busy} />
    </>
  )
}

function Blocked({ until }: { until: number }) {
  const time = new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return (
    <section className="youtube-problem" role="alert">
      <h2>YouTube has blocked downloads for a while</h2>
      <p>
        This happens after too many downloads in a short time. YouTube does it to your internet
        connection, so it isn't a fault in Dogear, and it usually goes away within an hour. Asking
        again too soon can make it last longer.
      </p>
      <p>
        <strong>You can try again at {time}.</strong> What was already downloaded is kept. If it
        keeps happening, wait until tomorrow, and turn off a VPN if you use one.
      </p>
    </section>
  )
}

const STAGES: Record<Job['stage'], string> = {
  idle: '',
  preparing: 'Getting ready',
  looking: 'Finding the video',
  captions: 'Getting the subtitles',
  downloading: 'Starting',
  joining: 'Putting the video together',
  saving: 'Saving the lesson',
}

function Working({ job }: { job: Job }) {
  const { stage, received, total, waiting } = job
  const counted = (stage === 'downloading' || stage === 'preparing') && received > 0 && !waiting
  const amount = total
    ? `${megabytes(received)} of ${megabytes(Math.max(total, received))}`
    : megabytes(received)
  const what = stage === 'preparing' ? 'Downloading yt-dlp, ' : ''
  return (
    <div className="youtube-working">
      <DownloadProgress
        label={STAGES[stage] === 'Starting' ? 'Downloading the video' : STAGES[stage]}
        status={
          waiting
            ? `Starts in ${waiting} ${waiting === 1 ? 'second' : 'seconds'}. YouTube makes everyone wait, as for its ads.`
            : counted
              ? what + amount
              : STAGES[stage]
        }
        spinning={!counted}
        received={counted || stage === 'joining' ? received : 0}
        total={total}
        onCancel={stage === 'saving' ? undefined : cancelDownload}
      />
      {stage === 'downloading' && (
        <p className="hint">
          {isNative
            ? 'Keep Dogear open until it is done. If it stops, it goes on from there next time.'
            : 'You can keep using Dogear in the meantime. If it stops, it goes on from there next time.'}
        </p>
      )}
    </div>
  )
}

function clock(seconds: number) {
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
  return (parts[0] ? parts : parts.slice(1))
    .map((n, i) => (i ? String(Math.floor(n)).padStart(2, '0') : n))
    .join(':')
}

/** What a language is called, also when it isn't one that Dogear teaches. */
function nameOf(code: string): string {
  try {
    return new Intl.DisplayNames('en', { type: 'language' }).of(code) ?? code
  } catch {
    // Some have a name of their own in the code.
    const [main = code] = code.split('-')
    return main === code ? code : nameOf(main)
  }
}

const size = (bytes: number) => (bytes ? `, ${megabytes(bytes)}` : '')

function Options(props: { job: Job; video: FoundVideo; lang: string; blocked: boolean }) {
  const { job, video, lang, blocked } = props
  const films = useMemo(() => videoChoices(video.formats, LIMIT), [video])
  const sounds = useMemo(() => soundChoices(video.formats), [video])
  const tracks = useMemo(() => tracksFor(video.captions, lang), [video, lang])
  const [kind, setKind] = useState<'video' | 'audio'>(films.length > 0 ? 'video' : 'audio')
  const [height, setHeight] = useState(0)
  const [quality, setQuality] = useState(0)
  const [title, setTitle] = useState(video.title)
  const [trackId, setTrackId] = useState(tracks[0]?.id ?? '')
  const [asking, setAsking] = useState(false)
  const picture = usePicture(job.picture)
  const { name } = language(lang)

  const film = films[height]
  const own = film?.sounds ?? []
  const choice =
    kind === 'audio' ? sounds[quality] : film && withSound(film, own[quality] ?? own[0])
  const track: Track | null = tracks.find((t) => t.id === trackId) ?? null
  const start = (with_: Track | null) => {
    setAsking(false)
    if (choice) void download({ lang, title, choice, track: with_ })
  }
  const busy = job.stage !== 'idle'
  const spoken = video.lang.split('-')[0]
  const other = !!spoken && tracksFor([{ id: '', lang: spoken, auto: true }], lang).length === 0
  const languages = [...new Set(video.captions.map((t) => nameOf(t.lang)))]

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault()
        if (track?.auto) setAsking(true)
        else start(track)
      }}
    >
      <div className="youtube-video">
        {picture && <img src={picture} alt="" />}
        <div>
          <strong>{video.title}</strong>
          <span className="hint">
            {[video.author, clock(video.duration), video.license].filter(Boolean).join(' · ')}
          </span>
          {!busy && (
            <button type="button" className="link" onClick={forgetVideo}>
              Choose another video
            </button>
          )}
        </div>
      </div>

      {films.length === 0 && sounds.length === 0 ? (
        <p role="alert">
          YouTube doesn't offer this video in a form that Dogear can download right now.
        </p>
      ) : (
        <fieldset className="form" disabled={busy}>
          <fieldset className="field">
            <legend>What to download</legend>
            <label className="pick">
              <input
                type="radio"
                name="kind"
                checked={kind === 'video'}
                disabled={films.length === 0}
                onChange={() => {
                  setKind('video')
                  setQuality(0)
                }}
              />
              Video with sound
            </label>
            <label className="pick">
              <input
                type="radio"
                name="kind"
                checked={kind === 'audio'}
                disabled={sounds.length === 0}
                onChange={() => {
                  setKind('audio')
                  setQuality(0)
                }}
              />
              Only the sound
            </label>
          </fieldset>

          {kind === 'video' && (
            <label className="field">
              <span>Video quality</span>
              <select
                value={height}
                onChange={(e) => {
                  setHeight(Number(e.target.value))
                  setQuality(0)
                }}
              >
                {films.map((f, i) => (
                  <option key={f.height} value={i}>
                    {i === 0 && 'Best: '}
                    {f.height}p{f.fps > 30 && ` ${f.fps} fps`}
                    {size(f.size)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(kind === 'audio' || own.length > 0) && (
            <label className="field">
              <span>Sound quality</span>
              <select value={quality} onChange={(e) => setQuality(Number(e.target.value))}>
                {(kind === 'audio' ? sounds.flatMap((s) => s.formats) : own).map((f, i) => (
                  <option key={f.id} value={i}>
                    {i === 0 && 'Best: '}
                    {f.rate} kbps{size(f.size)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {tracks.length > 0 ? (
            <label className="field">
              <span>Subtitles</span>
              <select value={trackId} onChange={(e) => setTrackId(e.target.value)}>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {nameOf(t.lang)}
                    {t.auto && ' (automatic)'}
                  </option>
                ))}
                <option value="">None</option>
              </select>
              <span className="hint">
                {track?.auto
                  ? tracks.some((t) => !t.auto)
                    ? 'Made by a computer. The other ones were made by a person and are better.'
                    : `Nobody made ${name} subtitles for this video, so only automatic ones are left.`
                  : track
                    ? 'These become the text of the lesson.'
                    : 'You can make subtitles yourself later.'}
              </span>
            </label>
          ) : (
            <p className="hint">
              This video has no {name} subtitles
              {languages.length > 0 && `, only ${languages.slice(0, 4).join(', ')}`}
              {languages.length > 4 && ' and others'}. You can still download it, and make subtitles
              yourself.
            </p>
          )}
          {other && (
            <p className="hint">
              YouTube says that people speak {nameOf(video.lang)} in this video, and it will be
              added to your {name} library.
            </p>
          )}

          <label className="field">
            <span>Title of the lesson</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>

          {asking && !busy ? (
            <section className="youtube-problem" role="alert">
              <h2>These subtitles were made automatically</h2>
              <p>
                A computer wrote down what it heard. Some words can be wrong, names often are, and
                full stops and commas may be missing. Don't rely on them for spelling or grammar. Do
                you want to use them?
              </p>
              <div className="panel-row">
                <button type="button" className="primary" onClick={() => start(track)}>
                  Use them
                </button>
                <button type="button" onClick={() => start(null)}>
                  Download without subtitles
                </button>
                <button type="button" className="quiet" onClick={() => setAsking(false)}>
                  Cancel
                </button>
              </div>
            </section>
          ) : (
            !busy && (
              <div>
                <div className="panel-row">
                  <button type="submit" className="primary" disabled={!choice || blocked}>
                    <Icon name="download" />
                    Download{choice?.size ? ` (${megabytes(choice.size)})` : ''}
                  </button>
                </div>
                <p className="hint">
                  Only download what you have permission for.{' '}
                  {kind === 'video'
                    ? `The video goes into the Dogear folder in your ${isNative ? "phone's Movies" : 'Videos'} folder, and stays there if you delete the lesson.`
                    : 'The sound is kept inside Dogear, with the lesson.'}
                </p>
              </div>
            )
          )}
        </fieldset>
      )}
    </form>
  )
}

function usePicture(picture: Blob | null) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!picture) return
    const url = URL.createObjectURL(picture)
    setSrc(url)
    return () => {
      setSrc('')
      URL.revokeObjectURL(url)
    }
  }, [picture])
  return src
}

/** Says what gets downloaded besides videos, and takes it away again. */
function Program({ busy }: { busy: boolean }) {
  const [here, setHere] = useState<boolean>()
  useEffect(() => {
    if (needsProgram && !busy) hasProgram().then(setHere, toastError)
  }, [busy])
  if (!needsProgram || here === undefined) return null
  const about = (
    <a href="https://github.com/yt-dlp/yt-dlp" target="_blank" rel="noreferrer">
      yt-dlp
    </a>
  )
  if (!here) {
    return (
      <p className="hint">
        The first time, Dogear downloads {about} (about 22 MB), a free program by other people that
        does the downloading. Dogear checks that it's really theirs before using it.
      </p>
    )
  }
  return (
    <p className="hint">
      Downloads are done by {about}, which Dogear keeps up to date.{' '}
      {!busy && (
        <button
          type="button"
          className="link"
          onClick={() =>
            removeProgram().then(() => {
              setHere(false)
              toast('yt-dlp is removed. Your videos stay.')
            }, toastError)
          }
        >
          Remove it from this computer
        </button>
      )}
    </p>
  )
}
