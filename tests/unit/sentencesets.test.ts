import { describe, expect, it } from 'vitest'
import { isVoice, offerLessonId } from '../../src/lib/stories'
import { storyLesson } from '../../src/lib/storylesson'
import {
  makeSets,
  oddOnes,
  readRows,
  readSentences,
  readTranslations,
} from '../../stories/sentences'
import { tidySound } from '../../stories/voices'

const dump = (instances: string[][], shown: string[]) => `
COPY t_instance (id, targetlanguage, trans, module_id) FROM stdin;
${instances.map((row) => row.join('\t')).join('\n')}
\\.

COPY public.t_usage_inst_rel (id, inst_id) FROM stdin;
${shown.map((id, i) => `${i}\t${id}`).join('\n')}
\\.
`

describe('reading the sentences of the modules', () => {
  it('reads rows with empty fields and escaped characters', () => {
    const rows = readRows(dump([['1', 'Hola.\\n', '\\N', 'vmod']], []), 't_instance')
    expect(rows).toEqual([{ id: '1', targetlanguage: 'Hola.\n', trans: null, module_id: 'vmod' }])
    expect(readRows(dump([], ['7']), 't_usage_inst_rel')).toEqual([{ id: '0', inst_id: '7' }])
    expect(() => readRows('', 't_instance')).toThrow('no t_instance')
  })

  it('takes only whole sentences of the vocabulary, each one once', () => {
    const source = dump(
      [
        ['1', 'Abre  la boca.\\n', 'x', 'vmod'],
        ['2', 'De otro módulo.', 'x', 'gmod'],
        ['3', 'No se usa.', 'x', 'vmod'],
        ['4', 'NULL', 'x', 'vmod'],
        ['5', 'Abre la boca.', 'x', 'vmod'],
        ['6', 'comer', 'x', 'vmod'],
        ['7', 'Esto está malNG', 'x', 'vmod'],
      ],
      ['1', '2', '4', '5', '6', '7'],
    )
    expect(readSentences(source, 'es')).toEqual([{ id: '1', text: 'Abre la boca.' }])
  })

  it('takes the spaces out of Japanese', () => {
    const source = dump([['1', '父は　 先生です。', 'x', 'vmod']], ['1'])
    expect(readSentences(source, 'ja')).toEqual([{ id: '1', text: '父は先生です。' }])
  })

  it('reads translations by number', () => {
    expect([...readTranslations('1178\tMy father is a teacher.\r\n1180\t\r\n')]).toEqual([
      ['1178', 'My father is a teacher.'],
    ])
  })
})

describe('making sets', () => {
  it('starts with the shortest and leaves nothing out', () => {
    const all = Array.from({ length: 51 }, (_, i) => ({ id: `${i}`, text: 'a'.repeat(51 - i) }))
    const sets = makeSets(all)
    expect(sets.map((set) => set.length)).toEqual([17, 17, 17])
    expect(sets.flat().map((s) => s.text.length)).toEqual(all.map((_, i) => i + 1))
  })

  it('cuts long silence around a quiet sentence and makes it louder', () => {
    const quiet = Int16Array.from({ length: 1000 }, (_, i) => (i >= 400 && i < 600 ? 10_000 : 20))
    const sound = tidySound(quiet, 100)
    expect(sound).toHaveLength(230)
    expect(Math.max(...sound)).toBe(29_490)
    const loud = Int16Array.from([32_767, -32_768])
    expect(tidySound(loud, 100)).toEqual(loud)
  })

  it('finds recordings that are far too short or too long', () => {
    const fine = Array.from({ length: 9 }, () => ({ text: 'a'.repeat(12), seconds: 2 }))
    const wrong = [0.3, 9].map((seconds) => ({ text: 'a'.repeat(12), seconds }))
    expect([...oddOnes([...fine, ...wrong])]).toEqual([9, 10])
  })
})

it('gives a set its own place in the library, apart from the stories', () => {
  const url = 'https://example.org'
  const source = { license: 'CC BY 4.0', licenseUrl: url, project: 'Modules', url }
  const offer = { id: '0003', first: '父は先生です。' }
  const voice = { name: 'Someone', ...source }
  expect(isVoice(voice)).toBe(true)
  const lesson = storyLesson(
    offer,
    {
      title: 'Japanese sentences 3',
      pages: [{ text: '父は先生です。', english: 'My father is a teacher.' }],
      credit: { text: 'Someone', ...source },
    },
    'ja',
  )
  expect(lesson).toMatchObject({
    id: 'sentences-ja-0003',
    course: 'Short sentences',
    order: 3,
    translations: ['My father is a teacher.'],
  })
  expect(offerLessonId('ja', { id: '0003', level: 1, pages: 4 })).toBe('story-ja-0003')
})
