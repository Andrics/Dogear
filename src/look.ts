// How text of a language is shown: in which characters, and with which readings above them.
import { useCallback, useMemo } from 'react'
import { hanzi } from './lib/hanzi'
import type { Ruby } from './lib/morphemes'
import type { Token } from './lib/text'
import { type Settings, useSettings } from './store'

export type Readings = Settings['readings'] | Settings['chineseReadings']

export interface Look {
  readings: Readings
  /** `original` for every language but Chinese. */
  characters: Settings['characters']
}

/** What the person chose for this language. */
export function useLook(lang: string): Look {
  const { readings, chineseReadings, characters } = useSettings()
  return useMemo(() => {
    if (lang === 'zh') return { readings: chineseReadings, characters }
    return { readings: lang === 'ja' ? readings : 'none', characters: 'original' }
  }, [lang, readings, chineseReadings, characters])
}

function shownAs(text: string, lang: string, characters: Look['characters']): string {
  if (lang !== 'zh' || characters === 'original') return text
  return hanzi()?.convert(text, characters) ?? text
}

/** Gives a function that writes text the way the person wants to see it. */
export function useShown(lang: string): (text: string) => string {
  const { characters } = useLook(lang)
  return useCallback((text) => shownAs(text, lang, characters), [lang, characters])
}

/**
 * The words of a whole sentence as they are shown. Only for showing: what is saved, looked up or
 * spoken is always the text of the lesson.
 */
export function dress(tokens: Token[], lang: string, { readings, characters }: Look): Token[] {
  const tables = hanzi()
  if (lang !== 'zh' || !tables || (readings === 'none' && characters === 'original')) return tokens
  // Which character is meant and how it is read often follow from the words around it.
  const text = tokens.map((t) => t.text).join('')
  const written = [...shownAs(text, lang, characters)]
  const pinyin = readings === 'none' ? [] : tables.readingsOf(tokens)
  let at = 0
  return tokens.map((token) => {
    const end = at + [...token.text].length
    const ruby: Ruby[] = []
    for (; at < end; at++) {
      const character = written[at] as string
      const reading = pinyin[at]
      const last = ruby.at(-1)
      if (reading) ruby.push([character, readings === 'zhuyin' ? tables.zhuyin(reading) : reading])
      else if (last && !last[1]) last[0] += character
      else ruby.push([character])
    }
    return {
      text: ruby.map(([part]) => part).join(''),
      norm: token.norm,
      ...(ruby.some(([, reading]) => reading) && { ruby }),
    }
  })
}
