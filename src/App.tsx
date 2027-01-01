import { type MouseEvent, useEffect, useLayoutEffect, useRef } from 'react'
import { FeedbackAddress } from './components/FeedbackAddress'
import { Icon } from './components/Icon'
import { Toaster, toastError } from './components/Toast'
import { STARTER_LANGUAGES } from './data/starters'
import { LANGUAGES, language } from './lib/languages'
import { dueCards } from './lib/terms'
import { useNotifications } from './notifications'
import { useRoute } from './router'
import { updateSettings, useSettings, useVocabulary } from './store'
import { Books } from './views/Books'
import { Import } from './views/Import'
import { LessonInfo } from './views/LessonInfo'
import { Library } from './views/Library'
import { NewSubtitles } from './views/NewSubtitles'
import { PictureEditor } from './views/PictureEditor'
import { Reader } from './views/Reader'
import { Review } from './views/Review'
import { Settings } from './views/Settings'
import { Stats } from './views/Stats'
import { Stories } from './views/Stories'
import { Subtitles } from './views/Subtitles'
import { Watch } from './views/Watch'
import { Words } from './views/Words'
import { YouTube } from './youtube/YouTube'

const TABS = [
  { path: 'library', name: 'Library', icon: 'library' },
  { path: 'review', name: 'Review', icon: 'review' },
  { path: 'words', name: 'Words', icon: 'words' },
  { path: 'stats', name: 'Stats', icon: 'stats' },
] as const

export function App() {
  const [view = 'library', id = ''] = useRoute()
  const { theme, lang } = useSettings()
  useNotifications()

  useEffect(() => {
    if (theme === 'auto') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
  }, [theme])

  if (!lang) {
    return (
      <>
        <Welcome />
        <Toaster />
      </>
    )
  }

  return (
    <div className={`app view-${view}`}>
      <TopBar view={view} id={id} />
      {view === 'read' ? (
        <Reader id={id} />
      ) : view === 'watch' ? (
        <Watch id={id} />
      ) : view === 'subtitles' ? (
        id ? (
          <Subtitles id={id} />
        ) : (
          <NewSubtitles key={lang} />
        )
      ) : view === 'lesson' ? (
        <LessonInfo id={id} />
      ) : view === 'picture' ? (
        <PictureEditor id={id} />
      ) : view === 'import' ? (
        <Import key={lang} />
      ) : view === 'youtube' ? (
        <YouTube key={lang} />
      ) : view === 'stories' ? (
        <Stories key={lang} />
      ) : view === 'books' ? (
        <Books key={lang} />
      ) : view === 'review' ? (
        <Review key={lang} />
      ) : view === 'words' ? (
        <Words key={lang} />
      ) : view === 'stats' ? (
        <Stats key={lang} />
      ) : view === 'settings' ? (
        <Settings />
      ) : (
        <Library />
      )}
      <Toaster />
    </div>
  )
}

function TopBar({ view, id }: { view: string; id: string }) {
  const { lang } = useSettings()
  const { all, sentences } = useVocabulary()
  const due = dueCards([...all.values(), ...sentences.values()]).length
  const followed = useRef(false)

  // A page opened from here starts at its top, however far down the last one was. Going back
  // keeps the place, which the browser remembers.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another page is shown
  useLayoutEffect(() => {
    if (followed.current) window.scrollTo(0, 0)
    followed.current = false
  }, [view, id])

  const follow = (e: MouseEvent<HTMLElement>) => {
    const link = (e.target as HTMLElement).closest('a')
    if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return
    if (link.hash === window.location.hash) window.scrollTo(0, 0)
    else followed.current = true
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only hears the links in it, which answer to the keyboard
    <header className="topbar" onClick={follow}>
      <a className="logo" href="#/library" aria-label="Dogear, go to the library">
        <span className="logo-mark" aria-hidden="true" />
        <span className="logo-name">Dogear</span>
      </a>
      <nav aria-label="Main">
        {TABS.map((tab) => (
          <a
            key={tab.path}
            href={`#/${tab.path}`}
            aria-current={view === tab.path ? 'page' : undefined}
          >
            <Icon name={tab.icon} />
            {tab.name}
            {tab.path === 'review' && due > 0 && (
              <span className="badge">
                {due > 999 ? '999+' : due}
                <span className="sr-only"> due</span>
              </span>
            )}
          </a>
        ))}
      </nav>
      <select
        className="lang-picker"
        aria-label="Language you're learning"
        value={lang}
        onChange={(e) => {
          const next = e.target.value
          // A lesson belongs to its language, so leave it first.
          if (id && ['read', 'watch', 'subtitles', 'picture', 'lesson'].includes(view))
            window.location.hash = '#/library'
          updateSettings({ lang: next }).catch(toastError)
        }}
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
      <a className="round quiet" href="#/settings" aria-label="Settings">
        <Icon name="settings" />
      </a>
    </header>
  )
}

function Welcome() {
  const pick = (lang: string) => updateSettings({ lang }).catch(toastError)
  const others = LANGUAGES.filter((l) => !STARTER_LANGUAGES.includes(l.code))
  return (
    <main className="welcome">
      <p className="logo">
        <span className="logo-mark" aria-hidden="true" />
        <span className="logo-name">Dogear</span>
      </p>
      <h1>Learn a language by reading things you like</h1>
      <p>
        Tap any word to see what it means. Dogear remembers which ones you know, so every page gets
        easier. It's free, and everything stays on this device.
      </p>
      <aside className="unfinished" aria-label="About this version">
        <strong>Dogear is still being made</strong>
        <p>
          This isn't the final version, so some things may change or not work well yet. Feedback is
          very welcome at <FeedbackAddress />.
        </p>
      </aside>
      <h2>What are you learning?</h2>
      <div className="lang-grid">
        {STARTER_LANGUAGES.map(language).map((l) => (
          <button key={l.code} type="button" onClick={() => pick(l.code)}>
            <strong lang={l.code}>{l.nativeName}</strong>
            {l.name}
          </button>
        ))}
      </div>
      <h2>More languages</h2>
      <p className="hint">
        These don't come with a starter story, but most have easy ones you can download.
      </p>
      <div className="lang-list">
        {others.map((l) => (
          <button key={l.code} type="button" onClick={() => pick(l.code)}>
            {l.name}
          </button>
        ))}
      </div>
    </main>
  )
}
