// Reads the stories of the Global African Storybook Project. Its format is described at
// https://github.com/global-asp/global-asp#source-format: a title, then the text of each page
// after a line with ##, and last a page that says who made it.
import { language } from '../src/lib/languages.ts'

export interface SourceStory {
  title: string
  /** Pages without text are empty, so that the pages of two languages stay side by side. */
  pages: string[]
  about: Record<string, string>
}

export interface Listed {
  title: string
  license: string
  licenseUrl: string
}

const ENDED = /[\p{Sentence_Terminal}…‥:：][\p{Pe}\p{Pf}\p{Pi}"'\s]*$/u

/** Joins lines that were only broken to fit the page of a book. */
function joinLines(text: string, lang: string): string {
  const space = language(lang).unspaced ? '' : ' '
  let out = ''
  for (const line of text.split('\n')) {
    const next = line.replace(/\*\*|\\$/g, '').trim()
    if (!next) continue
    out += out === '' ? next : (ENDED.test(out) ? '\n' : space) + next
  }
  return out
}

export function readStory(source: string, lang: string): SourceStory {
  const parts = source
    .replace(/\r\n?/g, '\n')
    .replace(/^\uFEFF/, '')
    .split(/^##[^\S\n]*$/m)
  const about: Record<string, string> = {}
  for (const [, key, value] of (parts.at(-1) ?? '').matchAll(/^\* *(\w+): *(.+)$/gm)) {
    about[(key as string).toLowerCase()] = (value as string).trim()
  }
  return {
    title: joinLines((parts[0] ?? '').match(/^# *(.+)$/m)?.[1] ?? '', lang),
    pages: parts.slice(1, -1).map((page) => joinLines(page, lang)),
    about,
  }
}

/** "CC-BY", "CC BY" and "BY" all mean the same. */
export const plainLicense = (name: string) =>
  `CC ${name.replace(/[[\]]/g, '').replace(/^CC[- ]/, '')}`.trim()

/** Reads a table with a line for each story: number, title, and somewhere a license. */
export function readTable(source: string): Map<string, Listed> {
  const found = new Map<string, Listed>()
  for (const line of source.split('\n')) {
    const cells = line.split(' | ').map((cell) => cell.trim())
    const [id = '', title = ''] = cells
    if (!/^\d{4}$/.test(id)) continue
    const license = cells.slice(2).find((cell) => /^\[?(CC[- ])?BY\b/.test(cell)) ?? ''
    const [, name = license, url = ''] = license.match(/^\[(.+?)\]\((.+?)\)/) ?? []
    found.set(id, {
      title: title.replace(/^\[(.+)\]\(.+\)$/, '$1').replace(/^_(.+)_$/, '$1'),
      license: plainLicense(name),
      licenseUrl: url,
    })
  }
  return found
}

/** The size of a JPEG, from its frame header. Null when it isn't one. */
export function jpegSize(data: Uint8Array): { width: number; height: number } | null {
  if (data[0] !== 0xff || data[1] !== 0xd8) return null
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  for (let at = 2; at + 9 < data.length; ) {
    if (data[at] !== 0xff) return null
    const marker = data[at + 1] as number
    if (marker === 0xff) at++
    else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) }
    } else at += 2 + view.getUint16(at + 2)
  }
  return null
}
