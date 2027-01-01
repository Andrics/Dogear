import { useEffect, useState } from 'react'
import { megabytes, useDownload } from '../dictionaries'
import { type SentenceSet, setLessonId } from '../lib/stories'
import { allSentences, downloadStories, getSentences, setsSize } from '../stories'
import { DownloadButton } from './DictionaryDownload'

/** How many sets show at first. Japanese has dozens. */
const SHOWN = 5

/** Short sentences read by a person, for languages that have them. */
export function SentenceSets(props: {
  lang: string
  name: string
  here: Set<string>
  /** Which lessons have a recording. */
  heard: Set<string>
}) {
  const { lang, name, here, heard } = props
  const [sets, setSets] = useState<SentenceSet[]>([])
  const [whole, setWhole] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setSets([])
    setWhole(false)
    // The stories on the same page already say when there is no connection.
    getSentences(lang, controller.signal).then(setSets, () => {})
    return () => controller.abort()
  }, [lang])
  if (sets.length === 0) return null

  const idOf = (set: SentenceSet) => setLessonId(lang, set.id)
  const missing = sets.filter((set) => !here.has(idOf(set)) || !heard.has(idOf(set)))
  const count = sets.reduce((n, set) => n + set.sentences, 0)
  return (
    <section className="sentence-sets" aria-label="Short sentences">
      <h2>Short sentences</h2>
      <p>
        {count.toLocaleString()} everyday sentences, each read by a person. They don't tell a story.
        The first sets have the shortest ones.
      </p>
      {missing.length > 1 && (
        <div className="all-stories">
          <DownloadButton
            id={allSentences(lang)}
            what={`all ${name} sentences`}
            label={`Download all ${missing.length} sets (${megabytes(setsSize(missing))})`}
            ready="The sentences are in your library"
            start={() => downloadStories(allSentences(lang), missing, lang, true)}
          />
        </div>
      )}
      <ul>
        {(whole ? sets : sets.slice(0, SHOWN)).map((set) => (
          <SetRow
            key={set.id}
            set={set}
            lang={lang}
            here={here.has(idOf(set))}
            heard={heard.has(idOf(set))}
          />
        ))}
      </ul>
      {!whole && sets.length > SHOWN && (
        <button type="button" onClick={() => setWhole(true)}>
          Show all {sets.length} sets
        </button>
      )}
    </section>
  )
}

function SetRow(props: { set: SentenceSet; lang: string; here: boolean; heard: boolean }) {
  const { set, lang, here, heard } = props
  const id = setLessonId(lang, set.id)
  const all = useDownload(allSentences(lang))
  const label = `${here ? 'Add recording' : 'Download'} (${megabytes(setsSize([set]))})`
  return (
    <li className="story sentence-set">
      <div>
        <strong>{set.title}</strong>
        <span className="hint">
          {set.sentences} sentences, such as{' '}
          <span lang={lang} dir="auto">
            {set.first}
          </span>
        </span>
      </div>
      <div className="story-actions">
        {here && (
          <a className="button" href={`#/read/${id}`} aria-label={`Open ${set.title}`}>
            Open
          </a>
        )}
        {!(here && heard) && !all && (
          <DownloadButton
            id={id}
            what={`the set ${set.title}`}
            label={label}
            name={`${label}, ${set.title}`}
            ready={`${set.title} is in your library`}
            start={() => downloadStories(id, [set], lang, true)}
          />
        )}
      </div>
    </li>
  )
}
