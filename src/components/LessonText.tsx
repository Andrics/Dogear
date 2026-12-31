import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import { language } from '../lib/languages'
import { savedParts } from '../lib/saved'
import { newTerm, type Status, type Term, termId, withStatus } from '../lib/terms'
import { findPhrases, type Sentence, type Token, tokenize } from '../lib/text'
import { dress, type Look, type Readings } from '../look'
import { getSettings, getVocabulary, saveTerm, type Vocabulary } from '../store'
import { toastError } from './Toast'
import type { Selected } from './WordPanel'

/** A run of words. Token positions, both included. */
export interface Selection {
  sentence: number
  from: number
  to: number
  /** The sentence that `to` is in, when that is a later one. */
  until?: number
}

/** The selected tokens of one sentence, or -1 for both when there are none. */
export function selectedTokens(selection: Selection | null, { index, tokens }: Sentence) {
  const none = { from: -1, to: -1 }
  if (!selection) return none
  const { sentence, until = sentence } = selection
  if (index < sentence || index > until) return none
  return {
    from: index === sentence ? selection.from : 0,
    to: index === until ? selection.to : tokens.length - 1,
  }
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
    parts: savedParts(
      range.flatMap((t) => (t.norm ? [t.norm] : [])),
      getVocabulary(),
    ),
    sentence,
    ...(selection.until === undefined && { range: { from: selection.from, to: selection.to } }),
    after: after.map((t) => t.text).join(''),
    ...(translation && { translation }),
  }
}

/**
 * Keeps the selection right when words are joined or split, since it counts the words of its
 * sentence. Gives what to call after a correction made here, with a place in the sentence whose
 * word is selected then. After any other one, `onLost` has to let go of the selection.
 */
export function useRefit(
  { cuts, lang }: Vocabulary,
  onSelect: (selection: Selection) => void,
  onLost: () => void,
) {
  const seen = useRef(cuts)
  useLayoutEffect(() => {
    if (seen.current === cuts) return
    seen.current = cuts
    onLost()
  })
  return ({ index, tokens }: Sentence, place: number) => {
    seen.current = getVocabulary().cuts
    let end = 0
    const now = tokenize(tokens.map((t) => t.text).join(''), lang)
    const at = now.findIndex((token) => {
      end += token.text.length
      return end > place && token.norm
    })
    if (at < 0) onLost()
    else onSelect({ sentence: index, from: at, to: at })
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
  /** Gives false when a tap wasn't meant to open the word. */
  onSelect: (selection: Selection, by: SelectedBy) => unknown
  /** A finger that seemed to select words was scrolling after all. */
  onCancel?: () => void
  /** Whether words of both sentences may be selected at once. */
  joined?: (a: number, b: number) => boolean
  /** Lets a finger select several words too. The page then only scrolls up and down. */
  touch?: boolean
  /** True while a finger crossing the words means something else, such as turning the page. */
  busy?: () => boolean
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
          else if (last) props.onCancel?.()
        }
        window.addEventListener('pointerup', end)
        window.addEventListener('pointercancel', end)
      }}
      onPointerOver={(e) => {
        const start = drag.current
        const word = wordAt(e.target)
        if (!start || !(e.buttons & 1) || !word || props.busy?.()) return
        if (word.s !== start.s && !props.joined?.(word.s, start.s)) return
        if (word.s === start.s && word.t === start.t && !start.last) return
        const back = word.s < start.s || (word.s === start.s && word.t < start.t)
        const [first, end] = back ? [word, start] : [start, word]
        start.last = {
          sentence: first.s,
          from: first.t,
          to: end.t,
          ...(end.s !== first.s && { until: end.s }),
        }
        onSelect(start.last, 'highlight')
      }}
      onClick={(e) => {
        const word = wordAt(e.target)
        const dragged = drag.current?.last
        drag.current = null
        if (!word || dragged) return
        if (e.shiftKey && selection?.sentence === word.s && selection.until === undefined) {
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
          selection.until === undefined &&
          selection.from === phrase.start &&
          selection.to === phrase.end - 1
        if (phrase && !open) {
          onSelect({ sentence: word.s, from: phrase.start, to: phrase.end - 1 }, 'tap')
          return
        }
        const opened = onSelect({ sentence: word.s, from: word.t, to: word.t }, 'tap')
        if (opened !== false) meet(props.sentences.get(word.s), word.t, lang)
      }}
      onKeyDown={(e) => {
        const word = wordAt(e.target)
        if (!word || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        const opened = onSelect({ sentence: word.s, from: word.t, to: word.t }, 'tap')
        if (opened !== false) meet(props.sentences.get(word.s), word.t, lang)
      }}
    >
      {props.children}
    </div>
  )
}

/** Marks that belong to the word before them. */
const CLOSING = /^[\p{Pe}\p{Pf}\p{Po}ー〜～…‥]/u

function wordClass(term: Term | undefined): string {
  if (!term) return 'word new'
  return term.status >= 1 && term.status <= 4 ? `word s${term.status}` : 'word'
}

const READING_LANG: Partial<Record<Readings, string>> = { pinyin: 'zh-Latn', zhuyin: 'zh-Bopo' }

/** The text of a word, with how it is read above it. Chinese has to be dressed first. */
export function written(token: Token, readings: Readings): React.ReactNode {
  if (readings === 'romaji' && token.romaji) {
    return (
      <ruby>
        {token.text}
        <rt lang="ja-Latn">{token.romaji}</rt>
      </ruby>
    )
  }
  if (readings === 'none' || readings === 'romaji' || !token.ruby) return token.text
  return token.ruby.map(([text, kana], i) =>
    kana ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a word never move
      <ruby key={i}>
        {text}
        <rt lang={READING_LANG[readings]}>{kana}</rt>
      </ruby>
    ) : (
      text
    ),
  )
}

export const SentenceText = memo(function SentenceText(props: {
  sentence: Sentence
  first: boolean
  vocabulary: Vocabulary
  from: number
  to: number
  reading: boolean
  bookmarked?: boolean
  look: Look
}) {
  const { sentence, vocabulary, from, to, look } = props
  const { tokens } = sentence
  const shown = useMemo(() => dress(tokens, vocabulary.lang, look), [tokens, vocabulary.lang, look])
  const { unspaced } = language(vocabulary.lang)
  const phrases = findPhrases(tokens, vocabulary.phrases)

  /** `whole` is a saved word that the text has in several pieces. */
  const render = (start: number, end: number, whole?: Term) =>
    shown.slice(start, end).map((token, offset) => {
      const i = start + offset
      const isSelected = i >= from && i <= to
      if (!token.norm) {
        return (
          <span key={i} className={isSelected ? 'selected' : undefined}>
            {token.text}
          </span>
        )
      }
      const term = whole ?? vocabulary.words.get(token.norm)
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
          {written(token, look.readings)}
        </span>
      )
    })

  const out: React.ReactNode[] = []
  const add = (start: number, end: number) => {
    for (const [offset, node] of render(start, end).entries()) {
      const i = start + offset
      // The box around a word would let the line break after it, even before a full stop.
      const keep = unspaced && out.length > 0 && CLOSING.test(tokens[i]?.text ?? '')
      out.push(
        keep ? (
          <span key={`kept-${i}`} className="kept">
            {out.pop()}
            {node}
          </span>
        ) : (
          node
        ),
      )
    }
  }
  let at = 0
  for (const { start, end, phrase } of phrases) {
    if (end - start === 1) continue
    add(at, start)
    const learning = phrase.status >= 1 && phrase.status <= 4
    out.push(
      <span
        key={`phrase-${start}`}
        className={learning ? 'phrase learning' : 'phrase'}
        title={phrase.meaning || undefined}
      >
        {render(start, end, phrase.parts.length === 1 ? phrase : undefined)}
      </span>,
    )
    at = end
  }
  add(at, tokens.length)
  const classes = ['sentence', props.reading && 'reading', props.bookmarked && 'bookmarked']
  return <span className={classes.filter(Boolean).join(' ')}>{out}</span>
})
