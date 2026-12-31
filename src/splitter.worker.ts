// Splits Japanese away from the page, so that reading stays smooth while the dictionary loads,
// and so that all of its memory is given back when this is stopped.
import { type Analyser, startAnalyser } from './lib/analyser'
import type { Word } from './lib/morphemes'
import { openPack } from './lib/splitpack'

export type Question =
  { pack: Uint8Array<ArrayBuffer> } | { sentences: string[] } | { forms: string[] }
export type Answer = { words: Word[][] } | { bases: string[] } | { error: string }

let analyser: Analyser

addEventListener('message', async ({ data }: MessageEvent<Question>) => {
  let answer: Answer
  try {
    if ('forms' in data) {
      answer = { bases: data.forms.map(analyser.baseOf) }
    } else {
      if ('pack' in data) analyser = await startAnalyser(await openPack(data.pack))
      answer = { words: 'sentences' in data ? data.sentences.map(analyser.split) : [] }
    }
  } catch (error) {
    answer = { error: error instanceof Error ? error.message : String(error) }
  }
  postMessage(answer)
})
