import { describe, expect, it } from 'vitest'
import { audioFileName, countWords, previewOf } from '../../src/lib/lesson'
import { newTerm, type Status } from '../../src/lib/terms'

describe('countWords', () => {
  it('tells known, seen and unknown words apart, and leaves out ignored ones', () => {
    const saved = new Map(
      Object.entries({ sol: 5, mar: 1, luz: 4, Ana: 0 }).map(([text, status]) => [
        text,
        newTerm({ lang: 'es', text, parts: [text], status: status as Status }),
      ]),
    )
    expect(countWords(['sol', 'mar', 'luz', 'Ana', 'pan', 'té', 'sal'], saved)).toEqual({
      known: 1,
      seen: 2,
      unknown: 3,
    })
  })
})

describe('previewOf', () => {
  it('leaves a short text whole', () => {
    expect(previewOf('Hola.\n\n¿Qué tal?')).toBe('Hola.\n¿Qué tal?')
  })

  it('cuts a long one between words', () => {
    expect(previewOf('uno dos tres cuatro', 10)).toBe('uno dos…')
  })

  it('cuts where it has to without spaces, and never through a character', () => {
    expect(previewOf('山'.repeat(30), 10)).toBe(`${'山'.repeat(10)}…`)
    expect(previewOf(`山${'𠮷'.repeat(30)}`, 10)).toBe(`山${'𠮷'.repeat(4)}…`)
  })
})

describe('audioFileName', () => {
  const recording = (name: string, type = '') => ({ name, blob: new Blob([], { type }) })

  it('is the title with the ending of the recording', () => {
    expect(audioFileName('¿Qué? 1/2: "Hola"', recording('x [abc].M4A'))).toBe('¿Qué 1 2 Hola.m4a')
    expect(audioFileName('猫の話', recording('a.webm'))).toBe('猫の話.webm')
  })

  it('goes by the type when the name has no ending', () => {
    expect(audioFileName('Uno', recording('sound', 'audio/mpeg'))).toBe('Uno.mp3')
    expect(audioFileName('Uno', recording('sound', 'audio/webm;codecs=opus'))).toBe('Uno.webm')
    expect(audioFileName('Uno', recording('sound'))).toBe('Uno')
  })

  it('always leaves a name that can be used', () => {
    expect(audioFileName('???', recording('a.mp3'))).toBe('audio.mp3')
    expect(audioFileName('Fin...', recording('a.mp3'))).toBe('Fin.mp3')
    expect(audioFileName('a'.repeat(300), recording('a.mp3'))).toHaveLength(84)
  })
})
