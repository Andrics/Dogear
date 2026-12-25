// @vitest-environment node
import { expect, it } from 'vitest'
import { makePack, openPack, PARTS, packHeader } from '../../src/lib/splitpack'

const parts = () =>
  PARTS.map((name, i): [string, Uint8Array<ArrayBuffer>] => [
    name,
    new Uint8Array(1000 * (i + 1)).fill(i),
  ])

it('gives back what was packed, and leaves the licences aside', async () => {
  const notice: [string, Uint8Array<ArrayBuffer>] = ['Notice.txt', new Uint8Array([1, 2])]
  const pack = await makePack([notice, ...parts()], '1.2.3')
  expect(packHeader(pack).header.engine).toBe('1.2.3')
  expect(Object.entries(await openPack(pack)).sort()).toEqual(parts().sort())
})

it('refuses a pack with something missing', async () => {
  await expect(openPack(await makePack(parts().slice(1)))).rejects.toThrow('damaged')
  const pack = await makePack(parts())
  await expect(openPack(pack.slice(0, -30))).rejects.toThrow()
})
