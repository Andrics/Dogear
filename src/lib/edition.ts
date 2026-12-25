import type { Lesson } from '../db'
import { parseText } from './text'

// Reading a page changes a lesson too, so the time of the latest change can't tell which text
// is the newer one. Each lesson therefore counts, for every device, how often that device
// replaced its text or its timing. A text that has seen all changes of another one comes after
// it. When neither has, both were changed apart from each other, and neither may get lost.

/** What a swap can replace in the lesson itself. Everything else in a lesson depends on it. */
export type Content = Pick<Lesson, 'text' | 'cues' | 'translations'>

export interface Edition {
  /** How many times each device changed the content. */
  versions: Record<string, number>
  /** Identifies the content this was written for. */
  mark: string
  at: number
  /** Marks of contents without an edition that came before, from older versions of the app. */
  replaced: string[]
}

/** Stands in for a device with an older version of the app, which doesn't count its changes. */
const OLDER_APP = 'older'

/** Going through a long text takes a moment, and a sync asks about every lesson several times. */
const marks = new WeakMap<Content, string>()

/** A short name for a content. The same content has the same one on every device. */
export function markOf(content: Content): string {
  let mark = marks.get(content)
  if (mark === undefined) {
    mark = findMark(content)
    marks.set(content, mark)
  }
  return mark
}

/** The same as comparing marks, but quicker. */
export const isSameContent = (a: Content, b: Content) =>
  a.text === b.text && timingOf(a) === timingOf(b)

const timingOf = ({ cues, translations }: Content) =>
  cues || translations
    ? JSON.stringify([cues?.map((c) => [c.start, c.end]) ?? null, translations ?? null])
    : ''

function findMark({ text, cues, translations }: Content): string {
  const source = JSON.stringify([
    text,
    cues?.map((c) => [c.start, c.end]) ?? null,
    translations ?? null,
  ])
  // cyrb53, which is enough to tell apart the few contents that one lesson ever has.
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

const raised = (versions: Edition['versions'], device: string) => ({
  ...versions,
  [device]: (versions[device] ?? 0) + 1,
})

/** The edition of a lesson, or null when no version that counts them has changed it. */
export function editionOf(lesson: Lesson): Edition | null {
  const { edition } = lesson
  if (!edition) return null
  const mark = markOf(lesson)
  if (edition.mark === mark) return edition
  // An older version changed the timing and left the edition as it was.
  return {
    ...edition,
    versions: raised(edition.versions, OLDER_APP),
    mark,
    at: Math.max(edition.at, lesson.updatedAt),
  }
}

/** The edition for new content that takes the place of what a lesson has now. */
export function nextEdition(
  before: Lesson,
  content: Content,
  device: string,
  now: number,
): Edition {
  const last = editionOf(before)
  return {
    versions: raised(last?.versions ?? {}, device),
    mark: markOf(content),
    at: now,
    replaced: last?.replaced ?? [markOf(before)],
  }
}

function join(a: Edition, b: Edition, mark: string): Edition {
  const versions = { ...a.versions }
  for (const [device, n] of Object.entries(b.versions)) {
    versions[device] = Math.max(versions[device] ?? 0, n)
  }
  return {
    versions,
    mark,
    at: Math.max(a.at, b.at),
    replaced: [...new Set([...a.replaced, ...b.replaced])].sort(),
  }
}

/** Whether everything that led to `b` is also part of `a`. */
const includes = (a: Edition, b: Edition) =>
  Object.entries(b.versions).every(([device, n]) => (a.versions[device] ?? 0) >= n)

export function sameEdition(a: Edition | undefined, b: Edition | undefined): boolean {
  if (!a || !b) return a === b
  return (
    a.mark === b.mark &&
    a.at === b.at &&
    includes(a, b) &&
    includes(b, a) &&
    a.replaced.toSorted().join() === b.replaced.toSorted().join()
  )
}

const sentencesOf = ({ text, lang }: Pick<Lesson, 'text' | 'lang'>) =>
  parseText(text, lang).flatMap((p) => p.sentences.map((s) => s.text))

const letters = ({ text }: Pick<Lesson, 'text'>) => text.replace(/\s+/g, '')

/** Whether one text is an edited form of the other, going by the sentences they share. */
export function isEdited(a: Pick<Lesson, 'text' | 'lang'>, b: Pick<Lesson, 'text' | 'lang'>) {
  if (letters(a) === letters(b)) return true
  const [one, other] = [sentencesOf(a), sentencesOf(b)]
  const [short, long] = one.length < other.length ? [one, other] : [other, one]
  const found = new Set(long)
  return short.length > 0 && short.filter((s) => found.has(s)).length * 2 >= short.length
}

export interface Settled {
  /** The lesson whose content stays. */
  winner: Lesson
  edition: Edition | undefined
  /** The other one, when its content would be lost otherwise. */
  lost?: Lesson
}

/** Decides between the contents of two copies of one lesson, the same way on every device. */
export function settle(mine: Lesson, theirs: Lesson): Settled {
  // How it is for most lessons, most of the time.
  if (!mine.edition && !theirs.edition && isSameContent(mine, theirs)) {
    return { winner: mine, edition: undefined }
  }
  const [m, t] = [editionOf(mine), editionOf(theirs)]
  const [mark, other] = [markOf(mine), markOf(theirs)]
  if (mark === other) {
    return { winner: mine, edition: (m && t ? join(m, t, mark) : (m ?? t)) ?? undefined }
  }
  const mineIsLater = (a: number, b: number) => (a === b ? mark > other : a > b)

  if (!m && !t) {
    const winner = mineIsLater(mine.updatedAt, theirs.updatedAt) ? mine : theirs
    return { winner, edition: undefined }
  }

  if (m && t) {
    const [ahead, behind] = [includes(m, t), includes(t, m)]
    if (ahead && !behind) return { winner: mine, edition: join(m, t, mark) }
    if (behind && !ahead) return { winner: theirs, edition: join(m, t, other) }
    return mineIsLater(m.at, t.at)
      ? { winner: mine, edition: join(m, t, mark), lost: theirs }
      : { winner: theirs, edition: join(m, t, other), lost: mine }
  }

  // Only one is counted, so an older version of the app had the other one last.
  const [counted, plain] = m ? [mine, theirs] : [theirs, mine]
  const edition = (m ?? t) as Edition
  const plainMark = markOf(plain)
  if (edition.replaced.includes(plainMark)) return { winner: counted, edition }
  if (plain.updatedAt <= edition.at) {
    // A built-in lesson that was never touched has nothing to lose.
    const untouched = plain.updatedAt <= 1
    return { winner: counted, edition, ...(!untouched && { lost: plain }) }
  }
  return {
    winner: plain,
    edition: {
      versions: raised(edition.versions, OLDER_APP),
      mark: plainMark,
      at: plain.updatedAt,
      replaced: [...edition.replaced, plainMark].sort(),
    },
    ...(!isEdited(counted, plain) && { lost: counted }),
  }
}

export const otherVersionId = (lesson: Lesson) => `${lesson.id}-${markOf(lesson)}`

/** A lesson of its own for content that lost its place. Every device makes the same one. */
export function otherVersion(lesson: Lesson): Lesson {
  const { edition, videoSync: _, ...rest } = lesson
  return {
    ...rest,
    id: otherVersionId(lesson),
    title: `${lesson.title} (other version)`,
    updatedAt: edition?.at ?? lesson.updatedAt,
  }
}

/** Finds places in one text again in another one. Null when a place isn't there anymore. */
export interface Places {
  /** Where a sentence is now, or else the place that is as far after the last one found. */
  at: (sentence: number) => number | null
  /** The same for an end, which is one past the last sentence. */
  until: (end: number) => number
}

export function findPlaces(from: Lesson, to: Lesson): Places {
  if (from.text === to.text) return { at: (sentence) => sentence, until: (end) => end }
  if (!isEdited(from, to)) return { at: () => null, until: () => 0 }
  const [before, after] = [sentencesOf(from), sentencesOf(to)]

  if (letters(from) === letters(to)) {
    // Only the lines were divided differently, so counting letters finds every place.
    const starts = (sentences: string[]) => {
      let sum = 0
      return sentences.map((s) => {
        sum += letters({ text: s }).length
        return sum - letters({ text: s }).length
      })
    }
    const [old, now] = [starts(before), starts(after)]
    const at = (sentence: number) => {
      const start = old[sentence]
      return start === undefined ? after.length : now.findLastIndex((other) => other <= start)
    }
    return { at, until: at }
  }

  const at = (sentence: number) => {
    for (let i = Math.min(sentence, before.length - 1); i >= 0; i--) {
      const places = after.flatMap((other, place) => (other === before[i] ? [place] : []))
      // A sentence that comes back several times keeps its turn.
      const turn = before.slice(0, i).filter((other) => other === before[i]).length
      const found = places[turn] ?? places.at(-1)
      if (found !== undefined) return Math.min(found + sentence - i, after.length - 1)
    }
    return null
  }
  return { at, until: (end) => (end > 0 ? (at(end - 1) ?? -1) + 1 : 0) }
}

/** The ready-made translations of the sentences that are still there. */
export function moveTranslations(from: Lesson, to: Lesson): string[] | undefined {
  if (!from.translations || from.text === to.text) return from.translations
  const known = new Map(sentencesOf(from).map((s, i) => [s, from.translations?.[i] ?? '']))
  const moved = sentencesOf(to).map((s) => known.get(s) ?? '')
  return moved.some(Boolean) ? moved : undefined
}
