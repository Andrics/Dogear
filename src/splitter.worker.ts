// Splits Japanese away from the page, so that reading stays smooth while the dictionary loads,
// and so that all of its memory is given back when this is stopped.
import { startAnalyser } from './lib/analyser'
import type { Word } from './lib/morphemes'
import { openPack } from './lib/splitpack'

export type Question = { pack: Uint8Array<ArrayBuffer> } | { sentences: string[] }
export type Answer = { words: Word[][] } | { error: string }

let split: (text: string) => Word[]

addEventListener('message', async ({ data }: MessageEvent<Question>) => {
  let answer: Answer
  try {
    if ('pack' in data) split = await startAnalyser(await openPack(data.pack))
    answer = { words: 'sentences' in data ? data.sentences.map((s) => split(s)) : [] }
  } catch (error) {
    answer = { error: error instanceof Error ? error.message : String(error) }
  }
  postMessage(answer)
})
