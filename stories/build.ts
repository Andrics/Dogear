// Makes the stories that Dogear offers for download. Only those that every source lists as
// CC BY are taken: the text, its English original, the pictures and the recordings.
//
//   node stories/build.ts <folder with the originals> <folder for the results>
//
// The originals are repositories of https://github.com/global-asp, see `stories/get.sh`. It needs
// ffmpeg for the recordings.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { LANGUAGES } from '../src/lib/languages.ts'
import {
  type Credit,
  isCredit,
  isVoice,
  levelOf,
  type PublishedFile,
  STORIES_FORMAT,
  type StoryFile,
  type StoryList,
  type StoryOffer,
} from '../src/lib/stories.ts'
import {
  jpegSize,
  oneOrBoth,
  plainLicense,
  readPage,
  readReaders,
  readStory,
  readTable,
  type SourceStory,
} from './source.ts'
import { joinRecordings } from './voices.ts'

const [from, to] = process.argv.slice(2)
if (!from || !to) throw new Error('Say where the originals are and where the results go.')
mkdirSync(to, { recursive: true })

const read = (...path: string[]) => readFileSync(join(from, ...path), 'utf8')
const commitOf = (repository: string) => read(repository, 'commit').trim()

/** Where the texts of a language are. French and Portuguese come from the first collection. */
const placeOf = (lang: string) => (['en', 'fr', 'pt'].includes(lang) ? 'asp-source' : 'global-asp')

const master = readTable(read('global-asp', 'MASTER.md'))
const index = readTable(read('global-asp', 'INDEX.md'))
const drawings = readTable(read('asp-imagebank', 'README.md'))
const coloured = readTable(read('gsn-imagebank', 'README.md'))
const recorded = readTable(read('gsn-audio', 'README.md'))
const readers = readReaders(read('gsn-audio', 'README.md'))

const FREE = 'CC BY'
const isFree = (id: string) =>
  master.get(id)?.license === FREE &&
  [index, drawings, coloured].every((table) => (table.get(id)?.license ?? FREE) === FREE)

function publish(name: string, end: string, data: Uint8Array): PublishedFile {
  const sha256 = createHash('sha256').update(data).digest('hex')
  const file = `${name}-${sha256.slice(0, 10)}.${end}`
  writeFileSync(join(to as string, file), data)
  return { file: `stories/${file}`, size: data.length, sha256 }
}

const covers = new Map<string, StoryOffer['cover']>()
function coverOf(id: string): StoryOffer['cover'] {
  const known = covers.get(id)
  if (known) return known
  const path = [join('gsn-imagebank', id), join('asp-imagebank', 'medium', id)]
    .map((folder) => join(from as string, folder, '01.jpg'))
    .find(existsSync)
  const data = path && readFileSync(path)
  const size = data && jpegSize(data)
  if (!size) throw new Error(`Story ${id} has no picture`)
  const cover = { ...publish(id, 'jpg', data), ...size }
  covers.set(id, cover)
  return cover
}

const filesOf = (lang: string) => {
  const folder = join(from, placeOf(lang), lang)
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((name) => /^\d{4}_.*\.md$/.test(name))
    .sort()
}

const originals = new Map<string, SourceStory>(
  filesOf('en').map((name) => [name.slice(0, 4), readStory(read('asp-source', 'en', name), 'en')]),
)

const versionOf = (url: string) => `${FREE} ${url.match(/\/(\d\.\d)\//)?.[1] ?? ''}`.trim()

function creditOf(id: string, lang: string, name: string, { about }: SourceStory): Credit {
  const place = placeOf(lang)
  const url = master.get(id)?.licenseUrl ?? ''
  return {
    text: about.text ?? '',
    ...(about.illustration && { pictures: about.illustration }),
    ...(about.translation && { translation: about.translation }),
    ...(about.adaptation && { adaptation: about.adaptation }),
    license: versionOf(url),
    licenseUrl: url,
    project: 'African Storybook',
    url: `https://github.com/global-asp/${place}/blob/${commitOf(place)}/${lang}/${encodeURIComponent(name)}`,
  }
}

const FREE_LINK = /^https:\/\/creativecommons\.org\/licenses\/by\/\d\.\d\/$/

interface Spoken {
  /** With the text that is read aloud, which isn't always the one in the collections. */
  story: SourceStory
  audio: PublishedFile
  voice: NonNullable<StoryFile['voice']>
}

const letters = ({ title, pages }: SourceStory) =>
  [title, ...pages].map((text) => text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '')).join('|')

/** The recording of a story, or null when there is none that may be shared and is whole. */
async function record(lang: string, id: string, ours?: SourceStory): Promise<Spoken | null> {
  const page = join(from as string, 'storybooks-outline', 'stories', lang, id, 'index.html')
  const folder = join(from as string, 'gsn-audio', lang, id, 'mp3')
  const listed = recorded.get(id)
  if (!isFree(id) || listed?.license !== FREE || !existsSync(folder) || !existsSync(page)) {
    return null
  }
  const site = readPage(readFileSync(page, 'utf8'), lang)
  if (!FREE_LINK.test(site.about.license ?? '') || !FREE_LINK.test(listed.licenseUrl)) return null
  const story = ours && letters(ours) === letters(site) ? ours : site
  const name = oneOrBoth(readers.get(lang) ?? '', site.about.voice ?? '')
  const url = `https://storybookscanada.ca/stories/${lang}/${id}/`
  const files = readdirSync(folder)
    .filter((file) => /^\d+\.mp3$/.test(file))
    .sort()
    .map((file) => join(folder, file))
  const license = versionOf(listed.licenseUrl)
  const joined = await joinRecordings(files, story.pages, {
    title: story.title,
    artist: name,
    album: 'Global Storybooks',
    comment: `${license}, ${listed.licenseUrl}. From ${url}, joined and made smaller for Dogear.`,
  })
  if ('fault' in joined) {
    console.log(`${lang}/${id} keeps no recording: ${joined.fault}`)
    return null
  }
  return {
    story,
    audio: publish(`${lang}-${id}`, 'mp3', joined.data),
    voice: { name, license, licenseUrl: listed.licenseUrl, url, cues: joined.cues },
  }
}

/** Every recording, a few at a time. */
const spoken = new Map<string, Spoken>()
const waiting = [...readers.keys()].flatMap((lang) =>
  [...recorded.keys()].map((id) => ({ lang, id })),
)
await Promise.all(
  Array.from({ length: availableParallelism() }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const { lang, id } = next
      const name = filesOf(lang).find((file) => file.startsWith(id))
      const ours = name ? readStory(read(placeOf(lang), lang, name), lang) : undefined
      const found = await record(lang, id, ours)
      if (found) spoken.set(`${lang}/${id}`, found)
    }
  }),
)

function creditOfPage(id: string, lang: string, { about }: SourceStory): Credit {
  return {
    text: about.text ?? '',
    ...(about.illustration && { pictures: about.illustration }),
    ...(about.translation && { translation: about.translation }),
    license: versionOf(about.license ?? ''),
    licenseUrl: about.license ?? '',
    project: 'Global Storybooks',
    url: `https://storybookscanada.ca/stories/${lang}/${id}/`,
  }
}

const problems: string[] = []
let total = 0
let voices = 0
let sound = 0
for (const { code } of LANGUAGES) {
  const stories: StoryOffer[] = []
  const left: string[] = []
  const names = new Map(filesOf(code).map((name) => [name.slice(0, 4), name]))
  const withVoice = [...recorded.keys()].filter((id) => spoken.has(`${code}/${id}`))
  for (const id of new Set([...names.keys(), ...withVoice])) {
    // The English collection is far bigger, so it only gives what others chose to translate.
    if (code === 'en' && !index.has(id)) continue
    const original = originals.get(id)
    const name = names.get(id)
    const ours = name ? readStory(read(placeOf(code), code, name), code) : undefined
    const heard = spoken.get(`${code}/${id}`)
    const story = heard?.story ?? ours
    const isOurs = !!story && story.pages.join() === ours?.pages.join()
    const licenses = [...(isOurs ? [ours] : []), original].map((s) =>
      plainLicense(s?.about.license ?? ''),
    )
    if (!isFree(id) || !original || !story || licenses.some((license) => license !== FREE)) {
      left.push(id)
      continue
    }
    const sideBySide = code !== 'en' && original.pages.length === story.pages.length
    const pages: StoryFile['pages'] = story.pages.flatMap((text, i) => {
      const english = sideBySide && original.pages[i]
      return text ? [{ text, ...(english && { english }) }] : []
    })
    // A few are a poem on a single page.
    if (story.pages.length < 3) continue
    const credit = isOurs
      ? creditOf(id, code, name as string, story)
      : creditOfPage(id, code, story)
    if (!story.title || pages.length < 3 || !isCredit(credit)) {
      problems.push(`${code}/${id} can't be read`)
      continue
    }
    const lines = pages.flatMap((page) => page.text.split('\n')).length
    if (heard && !(heard.voice.cues.length === lines && isVoice(heard.voice))) {
      problems.push(`${code}/${id} has a recording that doesn't fit`)
      continue
    }
    const words = original.pages.join(' ').split(/\s+/).length
    const level = levelOf(words, original.pages.filter(Boolean).length)
    const file: StoryFile = {
      title: story.title,
      pages,
      credit,
      ...(heard && { voice: heard.voice }),
    }
    if (heard) {
      voices++
      sound += heard.audio.size
    }
    stories.push({
      id,
      title: story.title,
      ...(code !== 'en' && { english: original.title }),
      level,
      pages: pages.length,
      author: credit.text,
      cover: coverOf(id),
      ...(heard && { audio: heard.audio }),
      ...publish(`${code}-${id}`, 'json', Buffer.from(JSON.stringify(file))),
    })
  }
  stories.sort((a, b) => a.level - b.level || a.pages - b.pages || Number(a.id) - Number(b.id))
  total += stories.length
  // Languages without stories get a list too, so that the app can tell none from no connection.
  const list: StoryList = { format: STORIES_FORMAT, stories }
  writeFileSync(join(to, `${code}.json`), JSON.stringify(list))
  const heard = stories.filter((s) => s.audio).length
  console.log(
    `${code}  ${stories.length} stories, ${heard} with a recording, ${left.length} left out for their license`,
  )
}

const size = [...covers.values()].reduce((n, c) => n + c.size, 0)
console.log(`${total} stories, ${covers.size} pictures of ${(size / 1e6).toFixed(1)} MB together`)
console.log(`${voices} recordings of ${(sound / 1e6).toFixed(0)} MB together`)
if (voices < 300) problems.push(`Only ${voices} recordings, which is far fewer than there were`)
if (total < 800) problems.push(`Only ${total} stories, which is far fewer than there were`)
if (problems.length > 0) throw new Error(`Not good enough to publish:\n${problems.join('\n')}`)
