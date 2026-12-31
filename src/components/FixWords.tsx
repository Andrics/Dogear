import { Fragment, useEffect, useRef, useState } from 'react'
import { charactersOf, correctionFor, cutId, stretchOf } from '../lib/cuts'
import { language } from '../lib/languages'
import { type Term, termId } from '../lib/terms'
import type { Sentence, Token } from '../lib/text'
import { useShown } from '../look'
import { getVocabulary, importTerms, removeTerms, saveCut } from '../store'
import { toast, toastError } from './Toast'
import type { Selected } from './WordPanel'

/** Saved by the tap that opened it, and nothing was done with it since. */
const justTapped = (term: Term | undefined, context: string): term is Term =>
  !!term &&
  term.status === 1 &&
  !term.meaning &&
  !term.note &&
  !term.memory &&
  term.context === context &&
  term.createdAt === term.updatedAt

const lengthOf = (tokens: Token[]) => tokens.reduce((n, t) => n + t.text.length, 0)

/** Lets people say where the selected word, and the ones next to it, begin and end. */
export function FixWords(props: {
  selected: Selected
  onFixed: (sentence: Sentence, place: number) => void
}) {
  const { lang, range, sentence } = props.selected
  const [open, setOpen] = useState(false)
  const stretch = range && stretchOf(sentence.tokens, range.from, range.to)
  if (!stretch) return null
  if (!open) {
    return (
      <div className="panel-row">
        <span className="hint">Wrong word?</span>
        <button type="button" onClick={() => setOpen(true)}>
          Join or split
        </button>
      </div>
    )
  }
  return (
    <Editor
      {...props}
      stretch={stretch}
      fixed={sentence.tokens.slice(range.from, range.to + 1).find((t) => t.cut)?.cut}
      name={language(lang).name}
      onClose={() => setOpen(false)}
    />
  )
}

function Editor(props: {
  selected: Selected
  stretch: NonNullable<ReturnType<typeof stretchOf>>
  /** The correction that the selected word comes from. */
  fixed: string | undefined
  name: string
  onFixed: (sentence: Sentence, place: number) => void
  onClose: () => void
}) {
  const { stretch, fixed, name, onFixed, onClose } = props
  const { lang, range, sentence } = props.selected
  const [cuts, setCuts] = useState(stretch.cuts)
  const [onlyHere, setOnlyHere] = useState(false)
  const shown = useShown(lang)
  const correction = correctionFor(stretch, cuts, lang)
  // The other characters are only used when they line up with the ones of the text.
  const written = charactersOf(shown(stretch.characters.join('')))
  const characters = written.length === stretch.characters.length ? written : stretch.characters
  const place = lengthOf(sentence.tokens.slice(0, range?.from))

  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    // Without braces, the promise that newer browsers give would be taken for a clean-up.
    void box.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const done = () => {
    // The panel shows another word from here on.
    box.current?.closest('.panel')?.scrollTo(0, 0)
    onClose()
    onFixed(sentence, place)
  }

  const save = () => {
    if (!correction) return
    const { letters, parts, replaced } = correction
    const wanted = { lang, letters, parts, ...(onlyHere && { sentence: sentence.text }) }
    const before = getVocabulary().cuts.find((c) => c.id === cutId(lang, letters, wanted.sentence))
    // A tap saves a word, but this one turned out not to be one.
    const { all } = getVocabulary()
    const tapped = [...replaced.map((t) => (t.norm ? [t.norm] : [])), props.selected.parts]
      .filter((p) => p.length > 0 && !(p.length === 1 && parts.includes(p[0] as string)))
      .map((p) => all.get(termId(lang, p)))
      .filter((term) => justTapped(term, sentence.text))
    saveCut(wanted).catch(toastError)
    if (tapped.length > 0) removeTerms(tapped.map((t) => t.id)).catch(toastError)
    done()
    toast(`Remembered: ${shown(parts.join(' | '))}`, {
      label: 'Undo',
      run: () => {
        saveCut({ ...wanted, parts: before?.parts ?? null }).catch(toastError)
        if (tapped.length > 0) importTerms(tapped).catch(toastError)
      },
    })
  }

  const undo = () => {
    const cut = getVocabulary().cuts.find((c) => c.id === fixed)
    if (!cut) return
    const { id: _, at: __, ...wanted } = cut
    saveCut({ ...wanted, parts: null }).catch(toastError)
    done()
  }

  return (
    <section ref={box} className="fix-words" aria-label="Join or split words">
      <p className="hint">Tap between two characters to join them or to split them there.</p>
      <div className="fix-line" lang={lang} dir={language(lang).rtl ? 'rtl' : 'ltr'}>
        {characters.map((character, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the characters never move
          <Fragment key={i}>
            {i > 0 && (
              <button
                type="button"
                aria-label={`Split between ${characters[i - 1]} and ${character}`}
                aria-pressed={!!cuts[i]}
                onClick={() => setCuts(cuts.map((cut, n) => (n === i ? !cut : cut)))}
              />
            )}
            <span>{character}</span>
          </Fragment>
        ))}
      </div>
      <label className="setting">
        <span>
          Only in this sentence
          <small>Otherwise it holds in all your {name} lessons.</small>
        </span>
        <input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} />
      </label>
      <div className="panel-row">
        <button type="button" className="primary" disabled={!correction} onClick={save}>
          Save
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        {fixed && (
          <button type="button" className="quiet" onClick={undo}>
            Take back my change
          </button>
        )}
      </div>
    </section>
  )
}
