import { memo, useRef } from 'react'
import { language } from '../lib/languages'
import { newTerm, type Status, type Term, termId, withStatus } from '../lib/terms'
import { findPhrases, type Sentence } from '../lib/text'
import { getSettings, getVocabulary, saveTerm, type Vocabulary } from '../store'
import { toastError } from './Toast'
import type { Selected } from './WordPanel'

/** A run of words in one sentence. Token positions, both included. */
export interface Selection {
  sentence: number
  from: number
  to: number
}

/** `highlight` while the words are being dragged over, `highlighted` when that ends. */
export type SelectedBy = 'tap' | 'highlight' | 'highlighted'

/** What the word panel needs to know about a selection. */
export function selectedIn(
  sentence: Sentence,
  selection: Selection,
  lang: string,
  translation?: string,
): Selected {
  const range = sentence.tokens.slice(selection.from, selection.to + 1)
  const after = sentence.tokens.slice(selection.to + 1)
  return {
    lang,
    text: range.map((t) => t.text).join(''),
    parts: range.flatMap((t) => (t.norm ? [t.norm] : [])),
    sentence,
    after: after.map((t) => t.text).join(''),
    ...(translation && { translation }),
  }
}

/** Puts the selected words in a stage, saving them first when they are new. */
export function setStage(selected: Selected, status: Status) {
  const { lang, parts } = selected
  const existing = getVocabulary().all.get(termId(lang, parts))
  const single = parts.length === 1 && lang !== 'de'
  saveTerm(
    existing
      ? withStatus(existing, status)
      : newTerm({
          lang,
          text: single ? (parts[0] as string) : selected.text,
          parts,
          context: selected.sentence.text,
          status,
        }),
  ).catch(toastError)
}

/** Saves a tapped word at stage 1 when it is new, unless the person turned that off. */
function meet(sentence: Sentence | undefined, token: number, lang: string) {
  const norm = sentence?.tokens[token]?.norm
  if (!sentence || !norm || !getSettings().autoLevel || getVocabulary().words.has(norm)) return
  setStage(selectedIn(sentence, { sentence: sentence.index, from: token, to: token }, lang), 1)
}

/** Text whose words can be tapped, or dragged over to select several. */
export function WordArea(props: {
  sentences: Map<number, Sentence>
  lang: string
  vocabulary: Vocabulary
  selection: Selection | null
  onSelect: (selection: Selection, by: SelectedBy) => void
  /** Lets a finger select several words too. The page then only scrolls up and down. */
  touch?: boolean
  className?: string
  style?: React.CSSProperties
  children: React.ReactNode
}) {
  const { lang, vocabulary, selection, onSelect } = props
  const drag = useRef<{ s: number; t: number; last: Selection | null } | null>(null)

  const wordAt = (target: EventTarget) => {
    const el = (target as HTMLElement).closest<HTMLElement>('[data-t]')
    return el && { s: Number(el.dataset.s), t: Number(el.dataset.t) }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the words inside are the controls
    <div
      className={`text ${language(lang).unspaced ? 'unspaced' : ''} ${props.className ?? ''}`}
      lang={lang}
      dir={language(lang).rtl ? 'rtl' : 'ltr'}
      style={{ ...props.style, ...(props.touch && { touchAction: 'pan-y' }) }}
      onPointerDown={(e) => {
        const word = wordAt(e.target)
        drag.current = null
        if (!word || !(props.touch || e.pointerType === 'mouse')) return
        const mine = { ...word, last: null }
        drag.current = mine
        // A finger stays tied to the word it came down on, unless it is let go.
        const target = e.target as HTMLElement
        if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId)
        // It may end outside the text.
        const end = (event: PointerEvent) => {
          window.removeEventListener('pointerup', end)
          window.removeEventListener('pointercancel', end)
          const { last } = mine as { last: Selection | null }
          if (last && event.type === 'pointerup') onSelect(last, 'highlighted')
        }
        window.addEventListener('pointerup', end)
        window.addEventListener('pointercancel', end)
      }}
      onPointerOver={(e) => {
        const start = drag.current
        const word = wordAt(e.target)
        if (!start || !(e.buttons & 1) || !word || word.s !== start.s) return
        if (word.t === start.t && !start.last) return
        start.last = {
          sentence: word.s,
          from: Math.min(start.t, word.t),
          to: Math.max(start.t, word.t),
        }
        onSelect(start.last, 'highlight')
      }}
      onClick={(e) => {
        const word = wordAt(e.target)
        const dragged = drag.current?.last
        drag.current = null
        if (!word || dragged) return
        if (e.shiftKey && selection?.sentence === word.s) {
          const from = Math.min(selection.from, word.t)
          onSelect({ sentence: word.s, from, to: Math.max(selection.to, word.t) }, 'tap')
          return
        }
        // The first tap on a word in a saved phrase opens the phrase, the second the word.
        const tokens = props.sentences.get(word.s)?.tokens ?? []
        const phrase = findPhrases(tokens, vocabulary.phrases).find(
          (m) => word.t >= m.start && word.t < m.end,
        )
        const open =
          phrase &&
          selection?.sentence === word.s &&
          selection.from === phrase.start &&
          selection.to === phrase.end - 1
        if (phrase && !open) {
          onSelect({ sentence: word.s, from: phrase.start, to: phrase.end - 1 }, 'tap')
          return
        }
        onSelect({ sentence: word.s, from: word.t, to: word.t }, 'tap')
        meet(props.sentences.get(word.s), word.t, lang)
      }}
      onKeyDown={(e) => {
        const word = wordAt(e.target)
        if (!word || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        onSelect({ sentence: word.s, from: word.t, to: word.t }, 'tap')
        meet(props.sentences.get(word.s), word.t, lang)
      }}
    >
      {props.children}
    </div>
  )
}

function wordClass(term: Term | undefined): string {
  if (!term) return 'word new'
  return term.status >= 1 && term.status <= 4 ? `word s${term.status}` : 'word'
}

export const SentenceText = memo(function SentenceText(props: {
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
