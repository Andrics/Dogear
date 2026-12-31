import { useEffect, useMemo, useRef, useState } from 'react'
import { setBackHandler } from '../back'
import { HeadMenu } from '../components/HeadMenu'
import { Icon } from '../components/Icon'
import { toast, toastError } from '../components/Toast'
import { WordDetails } from '../components/WordDetails'
import { foldHanzi } from '../lib/hanzi'
import { language } from '../lib/languages'
import { isSentence, type SentenceCard } from '../lib/sentences'
import {
  IGNORED,
  inOrder,
  isLearning,
  KNOWN,
  ORDERS,
  type Order,
  STATUS_NAMES,
  type Status,
  type Term,
} from '../lib/terms'
import { formatWordList, parseWordList } from '../lib/wordlist'
import { useShown } from '../look'
import { accept, saveFile } from '../platform'
import { importTerms, useSettings, useVocabulary } from '../store'

type Saved = Term | SentenceCard

const FILTERS = {
  learning: { name: 'Learning', keep: (c: Saved) => !isSentence(c) && isLearning(c.status) },
  known: { name: 'Known', keep: (c: Saved) => !isSentence(c) && c.status === KNOWN },
  phrases: { name: 'Phrases', keep: (c: Saved) => !isSentence(c) && c.parts.length > 1 },
  sentences: { name: 'Sentences', keep: isSentence },
  ignored: { name: 'Ignored', keep: (c: Saved) => !isSentence(c) && c.status === IGNORED },
  all: { name: 'Everything', keep: () => true },
}
type Filter = keyof typeof FILTERS

const PAGE = 100

export function Words() {
  const { lang } = useSettings()
  const vocabulary = useVocabulary()
  const [filter, setFilter] = useState<Filter>('learning')
  const [order, setOrder] = useState<Order>('newest')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [menu, setMenu] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)

  const all = useMemo(() => [...vocabulary.all.values()], [vocabulary])
  const cards = useMemo(
    () => [...all, ...vocabulary.sentences.values()],
    [all, vocabulary.sentences],
  )
  const query = search.trim().toLocaleLowerCase()
  const write = useShown(lang)
  const shown = useMemo(() => {
    // A search looks everywhere, whichever list is open.
    const found = cards.filter((c) =>
      query
        ? c.text.toLocaleLowerCase().includes(query) ||
          (lang === 'zh' && foldHanzi(c.text).includes(foldHanzi(query))) ||
          c.meaning.toLocaleLowerCase().includes(query)
        : FILTERS[filter].keep(c),
    )
    return inOrder(found, order, lang)
  }, [cards, filter, query, order, lang])

  // Looked up in everything, so a word stays open when a new level takes it off this list.
  const open = openId ? (vocabulary.all.get(openId) ?? vocabulary.sentences.get(openId)) : undefined

  const close = () => {
    const row = list.current?.querySelector<HTMLElement>('[aria-current]')
    setOpenId(null)
    // On a phone the list is hidden until the details are gone.
    requestAnimationFrame(() => row?.focus({ preventScroll: true }))
  }

  useEffect(() => {
    if (!open && !menu) return
    setBackHandler(() => {
      setMenu(false)
      setOpenId(null)
      return true
    })
    return () => setBackHandler(null)
  }, [open, menu])

  return (
    <main className="page">
      <header className="words-head">
        <h1>{language(lang).name} words</h1>
        <HeadMenu
          label="Import or export"
          button={<Icon name="more" />}
          open={menu}
          onOpen={setMenu}
        >
          <button
            type="button"
            onClick={() => {
              setMenu(false)
              file.current?.click()
            }}
          >
            Import list
          </button>
          <button
            type="button"
            disabled={all.length === 0}
            onClick={() => {
              setMenu(false)
              saveFile(
                `dogear-${lang}-words.txt`,
                formatWordList(all.filter((t) => t.status !== IGNORED)),
                'text/tab-separated-values',
              ).catch(toastError)
            }}
          >
            Export list
          </button>
        </HeadMenu>
        <input
          ref={file}
          type="file"
          accept={accept('.csv,.tsv,.txt,text/csv,text/plain')}
          hidden
          aria-label="Word list file"
          onChange={(e) => {
            const input = e.currentTarget
            const chosen = input.files?.[0]
            chosen
              ?.text()
              .then((source) => importTerms(parseWordList(source, lang)))
              .then((added) =>
                toast(
                  added === 0
                    ? 'No new words in that file'
                    : added === 1
                      ? '1 word added'
                      : `${added} words added`,
                ),
              )
              .catch(toastError)
              .finally(() => {
                input.value = ''
              })
          }}
        />
      </header>

      <div className={open ? 'words has-details' : 'words'}>
        <div className="words-list">
          <div className="word-filters">
            <input
              type="search"
              placeholder="Search words and meanings"
              aria-label="Search words, sentences and meanings"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setLimit(PAGE)
              }}
            />
            <div>
              <select
                aria-label="Show"
                // A search goes through everything, so that's what the list then shows.
                value={query ? 'all' : filter}
                onChange={(e) => {
                  setFilter(e.target.value as Filter)
                  setSearch('')
                  setLimit(PAGE)
                }}
              >
                {Object.entries(FILTERS).map(([key, { name, keep }]) => (
                  <option key={key} value={key}>
                    {name} ({cards.filter(keep).length.toLocaleString()})
                  </option>
                ))}
              </select>
              <select
                aria-label="Order"
                value={order}
                onChange={(e) => setOrder(e.target.value as Order)}
              >
                {Object.entries(ORDERS).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {shown.length === 0 ? (
            <div className="empty">
              <p>
                {query
                  ? 'Nothing saved matches that.'
                  : filter === 'sentences'
                    ? 'No sentences yet. While reading, tap a word and press Save sentence to review its whole sentence.'
                    : 'Nothing here yet. Words you save while reading show up in this list. You can also import a list from another app: a CSV file with a word and its meaning on each line.'}
              </p>
            </div>
          ) : (
            <ul className="word-list" ref={list}>
              {shown.slice(0, limit).map((card) => (
                <li key={card.id}>
                  <button
                    type="button"
                    aria-current={card.id === open?.id || undefined}
                    onClick={() => setOpenId(card.id)}
                  >
                    <Level status={card.status} />
                    <span>
                      <strong lang={lang}>{write(card.text)}</strong>
                      <span className={card.meaning ? 'meaning' : 'meaning none'}>
                        {card.meaning || 'No meaning yet'}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {shown.length > limit && (
            <button type="button" onClick={() => setLimit(limit + 200)}>
              Show more
            </button>
          )}
        </div>
        {open && <WordDetails key={open.id} card={open} onClose={close} />}
      </div>
    </main>
  )
}

function Level({ status }: { status: Status }) {
  return (
    <span className={`level level-of-${status}`}>
      <span className="sr-only">{STATUS_NAMES[status]}</span>
      {status === KNOWN ? (
        <Icon name="check" />
      ) : status === IGNORED ? (
        <Icon name="ignored" />
      ) : (
        <span aria-hidden="true">{status}</span>
      )}
    </span>
  )
}
