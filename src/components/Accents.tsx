import { useAccents } from '../accents'
import { beats, fallInWords, isHigh } from '../lib/accents'

/** The kana of a word with a line above the high part, which bends down where the pitch falls. */
export function Accents({ word, reading }: { word: string; reading?: string | undefined }) {
  const accents = useAccents(word, reading)
  if (accents.length === 0) return null
  return (
    <ul className="accents" aria-label="Pitch accent">
      {accents.flatMap(({ kana, accents, likely }) =>
        accents.map((accent) => (
          <li key={`${kana} ${accent}`}>
            <span lang="ja" className={likely ? 'accent likely' : 'accent'}>
              {beats(kana).map((beat, i) => (
                <span
                  // biome-ignore lint/suspicious/noArrayIndexKey: the same beat can come twice
                  key={i}
                  className={`${isHigh(i + 1, accent) ? 'high' : ''} ${i + 1 === accent ? 'falls' : ''}`.trim()}
                >
                  {beat}
                </span>
              ))}
            </span>
            <span className="hint">
              {likely && 'Probably '}
              {accent}, {fallInWords(kana, accent)}
              {likely && '. Worked out from similar words.'}
            </span>
          </li>
        )),
      )}
    </ul>
  )
}
