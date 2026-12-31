// Reads people's own dictionaries away from the page, so that it stays smooth meanwhile, and so
// that stopping halfway gives all the memory back.
import { type OwnDictionary, readDictionaries } from './lib/readers'

export interface Order {
  files: File[]
  lang: string
}
export type Report =
  { done: number } | { made: OwnDictionary } | { finished: true } | { error: string }

const report = (message: Report, transfer: Transferable[] = []) =>
  postMessage(message, { transfer })

addEventListener('message', async ({ data }: MessageEvent<Order>) => {
  try {
    let shown = 0
    const onProgress = (done: number) => {
      if (done - shown < 0.01 && done >= shown) return
      shown = done
      report({ done })
    }
    for await (const made of readDictionaries(data.files, data.lang, onProgress)) {
      report(
        { made },
        made.blocks.map((block) => block.buffer),
      )
    }
    report({ finished: true })
  } catch (error) {
    report({ error: error instanceof Error ? error.message : String(error) })
  }
})
