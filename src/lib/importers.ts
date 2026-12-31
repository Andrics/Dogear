import { strFromU8, unzipSync } from 'fflate'
import { cleanText } from './text.ts'

export interface Cue {
  /** Seconds. */
  start: number
  end: number
}

export interface Imported {
  title: string
  text: string
  /** One cue for each paragraph of the text, for subtitles. */
  cues?: Cue[]
}

function seconds(stamp: string): number {
  return stamp
    .replace(',', '.')
    .split(':')
    .reduce((total, part) => total * 60 + Number(part), 0)
}

const TIMING = /((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/

/** Reads SRT and WebVTT. Each caption becomes one line, so line n belongs to cue n. */
export function parseSubtitles(source: string): { text: string; cues: Cue[] } {
  const lines: string[] = []
  const cues: Cue[] = []
  for (const block of source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)) {
    const rows = block.split('\n')
    const at = rows.findIndex((row) => TIMING.test(row))
    const timing = at === -1 ? null : TIMING.exec(rows[at] ?? '')
    if (!timing) continue
    const text = cleanText(
      rows
        .slice(at + 1)
        .join(' ')
        .replace(/<[^>]*>|\{\\[^}]*\}/g, '')
        .replaceAll('&nbsp;', ' ')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&'),
    )
    if (!text) continue
    const cue = { start: seconds(timing[1] ?? ''), end: seconds(timing[2] ?? '') }
    const last = cues.at(-1)
    if (last && lines.at(-1) === text) {
      // Automatic captions often repeat a line. Keep it once and stretch its cue.
      last.end = cue.end
      continue
    }
    lines.push(text)
    cues.push(cue)
  }
  return { text: lines.join('\n'), cues }
}

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, div, section, article, tr, dt, dd'

/** Pulls readable text out of a page, one line per block of text. */
export function htmlToText(html: string, type: DOMParserSupportedType = 'text/html'): string {
  let doc = new DOMParser().parseFromString(html, type)
  if (type !== 'text/html' && doc.querySelector('parsererror')) {
    doc = new DOMParser().parseFromString(html, 'text/html')
  }
  const body = doc.querySelector('body') ?? doc.documentElement
  for (const el of body.querySelectorAll('script, style, svg, nav, rt, rp')) el.remove()
  // Line breaks in the source are only spaces. Real ones come from the elements.
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    node.textContent = (node.textContent ?? '').replace(/\s+/g, ' ')
  }
  for (const br of body.querySelectorAll('br')) br.replaceWith('\n')
  for (const el of body.querySelectorAll(BLOCKS)) {
    el.prepend('\n')
    el.append('\n')
  }
  return cleanText(body.textContent ?? '')
}

function resolvePath(base: string, href: string): string {
  const parts = base.split('/').slice(0, -1)
  for (const part of decodeURIComponent(href.split('#')[0] ?? '').split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.' && part !== '') parts.push(part)
  }
  return parts.join('/')
}

/** Reads the chapters of an EPUB in reading order. Very short sections are left out. */
export function parseEpub(data: Uint8Array): { title: string; chapters: Imported[] } {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(data, {
      filter: (f) => /\.(x?html?|xml|opf)$/i.test(f.name) && f.originalSize < 30_000_000,
    })
  } catch {
    throw new Error("This file isn't a readable EPUB.")
  }
  const read = (path: string) => (files[path] ? strFromU8(files[path]) : null)
  const xml = (source: string) => new DOMParser().parseFromString(source, 'application/xml')

  const container = read('META-INF/container.xml')
  const opfPath =
    container &&
    xml(container).getElementsByTagNameNS('*', 'rootfile')[0]?.getAttribute('full-path')
  const opfSource = opfPath ? read(opfPath) : null
  if (!opfPath || !opfSource) throw new Error("This file isn't a readable EPUB.")
  if (files['META-INF/encryption.xml'] && files['META-INF/rights.xml']) {
    throw new Error("This book is copy-protected, so it can't be opened here.")
  }

  const opf = xml(opfSource)
  const title = opf.getElementsByTagNameNS('*', 'title')[0]?.textContent?.trim() || 'Untitled book'
  const hrefs = new Map<string, string>()
  for (const item of opf.getElementsByTagNameNS('*', 'item')) {
    if (item.getAttribute('properties')?.split(/\s+/).includes('nav')) continue
    hrefs.set(item.getAttribute('id') ?? '', item.getAttribute('href') ?? '')
  }

  const chapters: Imported[] = []
  for (const ref of opf.getElementsByTagNameNS('*', 'itemref')) {
    const href = hrefs.get(ref.getAttribute('idref') ?? '')
    const source = href && read(resolvePath(opfPath, href))
    if (!source) continue
    const text = htmlToText(source, 'application/xhtml+xml')
    if (text.length < 200) continue
    const firstLine = text.split('\n')[0] ?? ''
    chapters.push({
      title: firstLine.length <= 80 ? firstLine : `Part ${chapters.length + 1}`,
      text,
    })
  }
  if (chapters.length === 0) throw new Error('No readable text was found in this book.')
  return { title, chapters }
}

/** Text files are usually UTF-8, but old ones often aren't. */
export function decodeText(data: Uint8Array): string {
  const [a, b] = data
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(data)
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(data)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return new TextDecoder('windows-1252').decode(data)
  }
}

export interface ImportedFile {
  /** Set when the file holds several lessons that belong together. */
  course?: string
  lessons: Imported[]
}

export function importFile(name: string, data: Uint8Array): ImportedFile {
  const title = name.replace(/\.[^.]+$/, '')
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  if (extension === 'epub') {
    const book = parseEpub(data)
    return { course: book.title, lessons: book.chapters }
  }
  const source = decodeText(data)
  if (extension === 'srt' || extension === 'vtt') {
    const { text, cues } = parseSubtitles(source)
    if (!text) throw new Error('No subtitles were found in this file.')
    return { lessons: [{ title, text, cues }] }
  }
  const text = /^x?html?$/.test(extension) ? htmlToText(source) : cleanText(source)
  if (!text) throw new Error('This file has no text in it.')
  return { lessons: [{ title, text }] }
}
