// Gets the engine and the model for a language, as src/listening/data/models.json lists them.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { unpack } from '../desktop/listening/files.js'
import parts from '../src/listening/data/models.json' with { type: 'json' }
import { modelsFor } from '../src/listening/models.ts'

const [to = '', lang = ''] = process.argv.slice(2)
async function get({ url, sha256 }: { url: string; sha256: string }): Promise<Buffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  const data = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(data).digest('hex') !== sha256) throw new Error(`${url} changed`)
  return data
}
const [engine] = parts.engines['linux-x64'].files
if (!engine) throw new Error('No engine')
mkdirSync(join(to, 'engine'), { recursive: true })
for (const [name, data] of unpack(await get(engine))) {
  if (engine.unpack.includes(name)) writeFileSync(join(to, 'engine', name), data)
}
writeFileSync(join(to, 'vad.onnx'), await get(parts.voice))
const [model = 'turbo'] = modelsFor(lang, Number.POSITIVE_INFINITY)
mkdirSync(join(to, model), { recursive: true })
for (const file of parts.models[model].files)
  writeFileSync(join(to, model, file.name), await get(file))
