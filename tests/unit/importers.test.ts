import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { decodeText, htmlToText, importFile, parseSubtitles } from '../../src/lib/importers'
import { buildLesson } from '../../src/lib/lesson'

const SRT = `1
00:00:01,000 --> 00:00:02,500
<i>Hola,</i>
¿qué tal?

2
00:00:03,000 --> 00:00:04,000
Muy bien.

3
00:00:04,000 --> 00:00:05,000
Muy bien.
`

describe('parseSubtitles', () => {
  it('makes one line for each caption and joins repeats', () => {
    expect(parseSubtitles(SRT)).toEqual({
      text: 'Hola, ¿qué tal?\nMuy bien.',
      cues: [
        { start: 1, end: 2.5 },
        { start: 3, end: 5 },
      ],
    })
  })

  it('reads WebVTT with a header, windows line ends and hours', () => {
    const vtt =
      'WEBVTT\r\n\r\nNOTE hi\r\n\r\n01:00:01.000 --> 01:00:02.000 align:start\r\nSí &amp; no\r\n'
    expect(parseSubtitles(vtt)).toEqual({ text: 'Sí & no', cues: [{ start: 3601, end: 3602 }] })
  })
})

describe('htmlToText', () => {
  it('keeps blocks apart and leaves out scripts and reading aids', () => {
    const html =
      '<body><h1>Uno</h1><p>Dos\n tres<br>cuatro</p><script>x()</script><p><ruby>犬<rt>いぬ</rt></ruby></p></body>'
    expect(htmlToText(html)).toBe('Uno\nDos tres\ncuatro\n犬')
  })
})

describe('decodeText', () => {
  it('reads old encodings', () => {
    expect(decodeText(new Uint8Array([0x61, 0xf1, 0x6f]))).toBe('año')
    expect(decodeText(strToU8('año'))).toBe('año')
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x61, 0x00]))).toBe('a')
  })
})

describe('importFile', () => {
  const chapter = (heading: string) =>
    `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body><h1>${heading}</h1><p>${'Una frase larga. '.repeat(20)}</p></body></html>`
  const epub = (extra: Record<string, string> = {}) =>
    zipSync(
      Object.fromEntries(
        Object.entries({
          'META-INF/container.xml':
            '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>',
          'OEBPS/book.opf': `<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Mi libro</dc:title></metadata><manifest><item id="b" href="text/dos%20b.xhtml"/><item id="a" href="text/uno.xhtml"/><item id="c" href="cover.xhtml"/></manifest><spine><itemref idref="c"/><itemref idref="a"/><itemref idref="b"/></spine></package>`,
          'OEBPS/text/uno.xhtml': chapter('Capítulo uno'),
          'OEBPS/text/dos b.xhtml': chapter('Capítulo dos'),
          'OEBPS/cover.xhtml':
            '<html xmlns="http://www.w3.org/1999/xhtml"><body>Cover</body></html>',
          ...extra,
        }).map(([name, body]) => [name, strToU8(body)]),
      ),
    )

  it('reads the chapters of a book in reading order', () => {
    const book = importFile('libro.epub', epub())
    expect(book.course).toBe('Mi libro')
    expect(book.lessons.map((l) => l.title)).toEqual(['Capítulo uno', 'Capítulo dos'])
  })

  it('explains a file it cannot read', () => {
    expect(() => importFile('x.epub', strToU8('nope'))).toThrow(/readable EPUB/)
    expect(() => importFile('x.srt', strToU8('nope'))).toThrow(/No subtitles/)
    expect(() => importFile('x.txt', strToU8('  '))).toThrow(/no text/)
  })
})

describe('buildLesson', () => {
  it('counts words and falls back to the first line as title', () => {
    const lesson = buildLesson({ title: '', text: 'Hola, hola.\nAdiós.' }, 'es')
    expect(lesson).toMatchObject({ title: 'Hola, hola.', words: 3, sentences: 2 })
    expect(lesson.vocab).toEqual(['hola', 'adiós'])
  })

  it('drops subtitle timing once the lines no longer match', () => {
    const { text, cues } = parseSubtitles(SRT)
    expect(buildLesson({ title: 'a', text, cues }, 'es').cues).toHaveLength(2)
    expect(buildLesson({ title: 'a', text: `${text}\nMás.`, cues }, 'es').cues).toBeUndefined()
  })
})
