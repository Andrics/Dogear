// Runs Lindera, which finds the words in Japanese text, with the parts of a downloaded pack.
import init, { loadDictionaryFromBytes, Mode, type Tokenizer, TokenizerBuilder } from 'lindera-wasm'
import { type Morpheme, type Word, wordsFrom } from './morphemes.ts'
import type { PackParts } from './splitpack.ts'

export async function startAnalyser(parts: PackParts): Promise<(text: string) => Word[]> {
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
  return (text) => wordsFrom(text, tokenizer.tokenize(text) as Morpheme[])
}
