// Makes the sets of short sentences that Dogear offers for download, each sentence read by a
// person. They are the examples in the vocabulary of the TUFS Language Modules, by the Tokyo
// University of Foreign Studies, under CC BY 4.0.
//
//   node stories/buildsentences.ts <folder with the originals> <folder for the results>
//
// See `stories/getsentences.sh` for the originals. It needs ffmpeg, and runs after
// `stories/build.ts` into the same folder.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { LANGUAGES, language } from '../src/lib/languages.ts'
import {
  type Credit,
  isCredit,
  isVoice,
  type PublishedFile,
  type SentenceList,
  type SentenceSet,
  STORIES_FORMAT,
  type StoryFile,
} from '../src/lib/stories.ts'
import { makeSets, oddOnes, readSentences, readTranslations } from './sentences.ts'
import { decode, joinSentences, lengthOf, tidySound } from './voices.ts'

const [from, to] = process.argv.slice(2)
if (!from || !to) throw new Error('Say where the originals are and where the results go.')
mkdirSync(to, { recursive: true })

/** What the modules call each language. Portuguese is that of Brazil, like the device's voice. */
const MODULES: Record<string, string> = {
  ...Object.fromEntries(
    ['ar', 'de', 'en', 'es', 'fr', 'id', 'ja', 'ko', 'ru', 'tr', 'vi', 'zh'].map((c) => [c, c]),
  ),
  pt: 'pb',
}

const LICENSE = {
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  project: 'TUFS Language Modules',
  url: 'https://www.coelang.tufs.ac.jp/mt/vmod/',
}
const UNIVERSITY = 'Tokyo University of Foreign Studies'

function publish(name: string, end: string, data: Uint8Array): PublishedFile {
  const sha256 = createHash('sha256').update(data).digest('hex')
  const file = `${name}-${sha256.slice(0, 10)}.${end}`
  writeFileSync(join(to as string, file), data)
  return { file: `stories/${file}`, size: data.length, sha256 }
}

/** The recordings of the example sentences, by their number. */
function recordingsOf(module: string): Map<string, string> {
  const folder = join(from as string, 'sounds', module)
  if (!existsSync(folder)) return new Map()
  return new Map(
    readdirSync(folder, { recursive: true })
      .map(String)
      .flatMap((file) => {
        const id = file.match(/(?:^|[\\/])inst_0*(\d+)\.mp3$/)?.[1]
        return id ? [[id, join(folder, file)] as const] : []
      }),
  )
}

/** Runs the work a few at a time, and keeps the order. */
async function each<T, R>(items: T[], work: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  const waiting = [...items.entries()]
  await Promise.all(
    Array.from({ length: availableParallelism() }, async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        results[next[0]] = await work(next[1], next[0])
      }
    }),
  )
  return results
}

const english = readTranslations(
  readFileSync(join(from, 'TALPCo', 'eng', 'data_eng-US.txt'), 'utf8'),
)
const problems: string[] = []
let sound = 0
for (const { code } of LANGUAGES) {
  const module = MODULES[code]
  const sets: SentenceSet[] = []
  if (module) {
    const dump = readFileSync(join(from, 'tufs', 'tufsdata', `vmod_${module}.sql`), 'utf8')
    const all = readSentences(dump, code)
    const files = recordingsOf(module)
    const heard = all.flatMap((sentence) => {
      const file = files.get(sentence.id)
      return file ? [{ ...sentence, file }] : []
    })
    const timed = await each(heard, async (s) => {
      const sound = tidySound(await decode(s.file))
      return { ...s, sound, seconds: lengthOf(sound) }
    })
    const odd = oddOnes(timed)
    const good = timed.filter((_, i) => !odd.has(i))
    const credit: Credit = {
      text: `the ${UNIVERSITY}`,
      // Only the Japanese sentences have the numbers that are used there.
      ...(code === 'ja' && { translation: 'the authors of TALPCo and Charles Kelly' }),
      ...LICENSE,
    }
    const built = await each(makeSets(good), async (sentences, i) => {
      const id = String(i + 1).padStart(4, '0')
      const title = `${language(code).name} sentences ${i + 1}`
      const { data, cues } = await joinSentences(
        sentences.map((s) => s.sound),
        {
          title,
          artist: UNIVERSITY,
          album: LICENSE.project,
          comment: `${LICENSE.license}, ${LICENSE.licenseUrl}. From ${LICENSE.url}, trimmed, joined and made smaller for Dogear.`,
        },
      )
      const voice = { name: `speakers of the ${UNIVERSITY}`, ...LICENSE }
      const pages = sentences.map(({ id, text }) => {
        const translated = code === 'ja' && english.get(id)
        return { text, ...(translated && { english: translated }) }
      })
      if (!isCredit(credit) || !isVoice(voice) || cues.length !== pages.length) {
        problems.push(`${code}/${id} isn't complete`)
      }
      const file: StoryFile = { title, pages, credit, voice: { ...voice, cues } }
      const audio = publish(`sentences-${code}-${id}`, 'mp3', data)
      sound += audio.size
      return {
        id,
        title,
        first: (sentences[0] as { text: string }).text,
        sentences: sentences.length,
        audio,
        ...publish(`sentences-${code}-${id}`, 'json', Buffer.from(JSON.stringify(file))),
      }
    })
    sets.push(...built)
    console.log(
      `${code}  ${good.length} sentences in ${sets.length} sets, ${all.length - heard.length} without a recording, ${odd.size} with one that doesn't fit`,
    )
    for (const i of odd) {
      const { id, text, seconds } = timed[i] as (typeof timed)[number]
      console.log(`    ${id} takes ${seconds.toFixed(1)} seconds: ${text}`)
    }
    if (good.length < 150) problems.push(`Only ${good.length} sentences for ${code}`)
  }
  // Every language gets a list, so that the app can tell none from no connection.
  const list: SentenceList = { format: STORIES_FORMAT, sets }
  writeFileSync(join(to, `sentences-${code}.json`), JSON.stringify(list))
}
console.log(`The recordings have ${(sound / 1e6).toFixed(0)} MB together`)
if (problems.length > 0) throw new Error(`Not good enough to publish:\n${problems.join('\n')}`)
