// Makes the stories that Dogear offers for download. Only those that every source lists as
// CC BY are taken: the text, its English original and the pictures.
//
//   node stories/build.ts <folder with the originals> <folder for the results>
//
// The originals are four repositories of https://github.com/global-asp, see `stories/get.sh`.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LANGUAGES } from '../src/lib/languages.ts'
import {
  type Credit,
  isCredit,
  levelOf,
  type PublishedFile,
  STORIES_FORMAT,
  type StoryFile,
  type StoryList,
  type StoryOffer,
} from '../src/lib/stories.ts'
import { jpegSize, plainLicense, readStory, readTable, type SourceStory } from './source.ts'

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

function creditOf(id: string, lang: string, name: string, { about }: SourceStory): Credit {
  const place = placeOf(lang)
  const url = master.get(id)?.licenseUrl ?? ''
  return {
    text: about.text ?? '',
    ...(about.illustration && { pictures: about.illustration }),
    ...(about.translation && { translation: about.translation }),
    ...(about.adaptation && { adaptation: about.adaptation }),
    license: `${FREE} ${url.match(/\/(\d\.\d)\//)?.[1] ?? ''}`.trim(),
    licenseUrl: url,
    project: 'African Storybook',
    url: `https://github.com/global-asp/${place}/blob/${commitOf(place)}/${lang}/${encodeURIComponent(name)}`,
  }
}

const problems: string[] = []
let total = 0
for (const { code } of LANGUAGES) {
  const stories: StoryOffer[] = []
  const left: string[] = []
  for (const name of filesOf(code)) {
    const id = name.slice(0, 4)
    // The English collection is far bigger, so it only gives what others chose to translate.
    if (code === 'en' && !index.has(id)) continue
    const original = originals.get(id)
    const story = readStory(read(placeOf(code), code, name), code)
    const licenses = [story, original].map((s) => plainLicense(s?.about.license ?? ''))
    if (!isFree(id) || !original || licenses.some((license) => license !== FREE)) {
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
    const credit = creditOf(id, code, name, story)
    if (!story.title || pages.length < 3 || !isCredit(credit)) {
      problems.push(`${code}/${name} can't be read`)
      continue
    }
    const words = original.pages.join(' ').split(/\s+/).length
    const level = levelOf(words, original.pages.filter(Boolean).length)
    const file: StoryFile = { title: story.title, pages, credit }
    stories.push({
      id,
      title: story.title,
      ...(code !== 'en' && { english: original.title }),
      level,
      pages: pages.length,
      author: credit.text,
      cover: coverOf(id),
      ...publish(`${code}-${id}`, 'json', Buffer.from(JSON.stringify(file))),
    })
  }
  stories.sort((a, b) => a.level - b.level || a.pages - b.pages || Number(a.id) - Number(b.id))
  total += stories.length
  // Languages without stories get a list too, so that the app can tell none from no connection.
  const list: StoryList = { format: STORIES_FORMAT, stories }
  writeFileSync(join(to, `${code}.json`), JSON.stringify(list))
  console.log(`${code}  ${stories.length} stories, ${left.length} left out for their license`)
}

const size = [...covers.values()].reduce((n, c) => n + c.size, 0)
console.log(`${total} stories, ${covers.size} pictures of ${(size / 1e6).toFixed(1)} MB together`)
if (total < 800) problems.push(`Only ${total} stories, which is far fewer than there were`)
if (problems.length > 0) throw new Error(`Not good enough to publish:\n${problems.join('\n')}`)
