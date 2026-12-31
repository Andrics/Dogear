// Runs Lindera, which finds the words in Japanese text, with the parts of a downloaded pack.
import init, { loadDictionaryFromBytes, Mode, type Tokenizer, TokenizerBuilder } from 'lindera-wasm'
import { baseOf, type Morpheme, type Word, wordsFrom } from './morphemes.ts'
import type { PackParts } from './splitpack.ts'

export interface Analyser {
  split: (text: string) => Word[]
  /** The form a dictionary lists of a word. */
  baseOf: (word: string) => string
}

export async function startAnalyser(parts: PackParts): Promise<Analyser> {
  await init({ module_or_path: parts['lindera_wasm_bg.wasm'] })
  const dictionary = loadDictionaryFromBytes(
    parts['metadata.json'],
    parts['dict.trie'],
    parts['dict.valsidx'],
    parts['dict.vals'],
    parts['dict.wordsidx'],
    parts['dict.words'],
    parts['matrix.mtx'],
    parts['char_def.bin'],
    parts['unk.bin'],
  )
  const builder = new TokenizerBuilder()
  builder.setDictionaryInstance(dictionary)
  builder.setMode(Mode.normal())
  const tokenizer: Tokenizer = builder.build()
  const pieces = (text: string) => tokenizer.tokenize(text) as Morpheme[]
  return {
    split: (text) => wordsFrom(text, pieces(text)),
    baseOf: (word) => baseOf(word, pieces(word)),
  }
}
