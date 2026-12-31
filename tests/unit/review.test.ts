import { describe, expect, it } from 'vitest'
import { spokenAt } from '../../src/lib/cues'
import { isMemory } from '../../src/lib/memory'
import {
  aheadCards,
  answered,
  check,
  countDue,
  drop,
  faceOf,
  gradesFor,
  newSession,
  ofKind,
  pick,
  suggest,
  upcoming,
} from '../../src/lib/review'
import { newSentence } from '../../src/lib/sentences'
import { DAY, KNOWN, MINUTE, newTerm, review, type Status, type Term } from '../../src/lib/terms'

const NOW = new Date(2027, 0, 15, 12).getTime()
const term = (text: string, status: Status = 1, change: Partial<Term> = {}) =>
  newTerm({ lang: 'es', text, parts: [text], meaning: 'x', status, due: NOW, ...change }, NOW - DAY)
const sentence = (change = {}) => ({
  ...newSentence({ lang: 'es', text: 'El gato duerme.', meaning: 'x' }, NOW - 2 * DAY),
  due: NOW,
  ...change,
})

describe('faceOf', () => {
  it('asks the way that was chosen', () => {
    expect(faceOf(term('gato'), 'flip')).toBe('flip')
    expect(faceOf(term('gato'), 'listen')).toBe('listen')
    expect(faceOf(term('gato'), 'type')).toBe('type')
  })

  it('never asks to type a sentence, or a word without a meaning', () => {
    expect(faceOf(sentence(), 'type')).toBe('flip')
    expect(faceOf(term('gato', 1, { meaning: '' }), 'type')).toBe('flip')
    for (const status of [1, 2, 3, 4, 5] as const) {
      expect(faceOf(sentence({ status }), 'mixed')).not.toBe('type')
      expect(faceOf(term('gato', status, { meaning: '' }), 'mixed')).not.toBe('type')
    }
  })

  it('gets harder as a word is learned, and only checks known ones', () => {
    const faces = ([1, 2, 3, 4, 5] as const).map((s) => faceOf(term('gato', s), 'mixed'))
    expect(faces).toEqual(['flip', 'listen', 'type', 'type', 'flip'])
  })
})

describe('what to review', () => {
  const cards = [term('uno'), term('dos', 2), term('tres', KNOWN), sentence()]

  it('picks the kind and the number that were asked for', () => {
    expect(pick(cards, 'all', 0, NOW)).toHaveLength(4)
    expect(pick(cards, 'all', 2, NOW)).toHaveLength(2)
    expect(pick(cards, 'sentences', 0, NOW)).toEqual(['es||El gato duerme.'])
    expect(ofKind(cards, 'words')).toHaveLength(3)
  })

  it('tells new cards from ones that were seen before', () => {
    const missed = review(term('cuatro'), 'again', NOW)
    expect(missed.status).toBe(1)
    expect(countDue([...cards, missed])).toEqual({ fresh: 2, learning: 2, checks: 1 })
  })

  it('looks ahead at what comes back, by calendar day', () => {
    const later = [
      term('hoy', 1, { due: NOW + 1 }),
      term('lejos', 4, { due: NOW + 30 * DAY }),
      term('semana', 2, { due: NOW + 5 * DAY }),
      // Tomorrow evening, which is more than a day away.
      term('mañana', 2, { due: NOW + 1.4 * DAY }),
      term('sabido', KNOWN, { due: NOW + DAY }),
    ]
    expect(upcoming([...cards, ...later], NOW)).toEqual({ tomorrow: 2, week: 3 })
    expect(aheadCards(later, NOW).map((c) => c.text)).toEqual(['hoy', 'mañana', 'semana', 'lejos'])
  })
})

describe('a session', () => {
  const ids = Array.from({ length: 12 }, (_, i) => `${i}`)

  it('brings a missed card back after a few others', () => {
    const missed = answered(newSession(ids), '0', 'again')
    expect(missed.queue.indexOf('0')).toBe(8)
    expect(missed).toMatchObject({ missed: ['0'], done: [] })
    expect(answered(newSession(['a', 'b']), 'a', 'again').queue).toEqual(['b', 'a'])
    expect(answered(newSession(['a']), 'a', 'again').queue).toEqual(['a'])
  })

  it('counts a card once, however often it was missed', () => {
    let session = newSession(['a'])
    for (const grade of ['again', 'again', 'good'] as const) session = answered(session, 'a', grade)
    expect(session).toEqual({ queue: [], done: ['a'], missed: ['a'] })
  })

  it('leaves the session it came from alone, so an answer can be undone', () => {
    const before = newSession(ids)
    answered(before, '0', 'good')
    expect(before).toEqual(newSession(ids))
    expect(drop(before, '3').queue).toHaveLength(11)
  })
})

describe('check', () => {
  const says = (answer: string, text: string, lang = 'es') =>
    check(answer, { parts: text.split(' '), lang })

  it('ignores capitals, spaces and punctuation', () => {
    expect(says(' Árbol. ', 'árbol')).toBe('right')
    expect(says('buenos  días', 'buenos días')).toBe('right')
  })

  it('is lenient about accents and one slip of the finger', () => {
    expect(says('arbol', 'árbol')).toBe('close')
    expect(says('mercdo', 'mercado')).toBe('close')
    expect(says('mercadoo', 'mercado')).toBe('close')
    expect(says('mercaod', 'mercado')).toBe('close')
    expect(says('marcado', 'mercado')).toBe('close')
  })

  it('takes another word for what it is', () => {
    expect(says('', 'mercado')).toBe('wrong')
    expect(says('casa', 'cama')).toBe('wrong')
    expect(says('marcada', 'mercado')).toBe('wrong')
    expect(says('学校', '学生', 'ja')).toBe('wrong')
  })
})

describe('suggest', () => {
  it('only suggests an answer that can be chosen', () => {
    for (const four of [true, false]) {
      for (const verdict of ['right', 'close', 'wrong', null] as const) {
        expect(gradesFor(four)).toContain(suggest(verdict, four))
      }
    }
  })

  it('takes a slip for hard, or for known when there is no Hard', () => {
    expect(suggest('close', true)).toBe('hard')
    expect(suggest('close', false)).toBe('good')
    expect(suggest('wrong', false)).toBe('again')
  })
})

describe('with only Forgot and Knew it', () => {
  it('still gets a word known, and takes a missed known word back to learning', () => {
    let word = term('gato')
    for (let i = 0; i < 4; i++) word = review(word, 'good', word.due)
    expect(word.status).toBe(KNOWN)
    const checked = review(word, 'good', word.due)
    expect(checked.status).toBe(KNOWN)
    expect(checked.due - checked.updatedAt).toBeGreaterThan(60 * DAY)
    expect(review(word, 'again', word.due).status).toBeLessThan(KNOWN)
  })
})

describe('misses', () => {
  it('counts occasions, not every try', () => {
    let word = review(term('gato', 3), 'again', NOW)
    word = review(word, 'again', NOW + 10 * MINUTE)
    expect(word.memory?.misses).toBe(1)
    word = review(word, 'good', NOW + 20 * MINUTE)
    expect(word.memory?.misses).toBe(1)
    word = review(word, 'again', NOW + 3 * DAY)
    expect(word.memory?.misses).toBe(2)
    expect(isMemory(word.memory)).toBe(true)
  })

  it('is left out for a word that was never missed', () => {
    expect(review(term('gato'), 'good', NOW).memory).not.toHaveProperty('misses')
  })
})

describe('spokenAt', () => {
  const cues = [
    { start: 1, end: 3 },
    { start: 3.5, end: 6 },
    { start: 7, end: 9 },
  ]
  const text = 'El gato duerme.\nTodos los sábados,\nClara va al mercado. Es tarde.'
  const lesson = { text, cues, lang: 'es' }

  it('finds the line of a sentence', () => {
    expect(spokenAt(lesson, 'El gato duerme.')).toEqual({ start: 1, end: 3 })
    expect(spokenAt(lesson, 'Es tarde.')).toEqual({ start: 7, end: 9 })
  })

  it('spans the lines a sentence was spread over', () => {
    expect(spokenAt(lesson, 'Todos los sábados, Clara va al mercado.')).toEqual({
      start: 3.5,
      end: 9,
    })
    const japanese = { text: '猫が\n寝る。', cues, lang: 'ja' }
    expect(spokenAt(japanese, '猫が寝る。')).toEqual({ start: 1, end: 6 })
  })

  it('gives nothing without the sentence, its timing, or for a very long stretch', () => {
    expect(spokenAt(lesson, 'No está.')).toBeNull()
    expect(spokenAt(lesson, '')).toBeNull()
    expect(spokenAt({ text, lang: 'es' }, 'El gato duerme.')).toBeNull()
    const untimed = { ...lesson, cues: [{ start: -1, end: -1 }, ...cues.slice(1)] }
    expect(spokenAt(untimed, 'El gato duerme.')).toBeNull()
    const long = { ...lesson, cues: [{ start: 0, end: 300 }, ...cues.slice(1)] }
    expect(spokenAt(long, 'El gato duerme.')).toBeNull()
  })
})
