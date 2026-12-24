import { describe, expect, it } from 'vitest'
import {
  blockFor,
  openDictionary,
  packDictionary,
  type StoredEntry,
  unpackBlock,
} from '../../src/lib/dictfile'

const entries = Array.from({ length: 3000 }, (_, i): StoredEntry => {
  const key = `w${(i * 7919) % 3000}`
  return [key, { w: key, s: [['noun', `meaning ${key}, 意味`]] }]
})

describe('dictionary files', () => {
  const file = packDictionary('es', entries.length, [...entries])
  const { header, blocks } = openDictionary(file)
  const first = header.blocks.map(([key]) => key)

  it('finds every word again', () => {
    expect(blocks.length).toBeGreaterThan(1)
    const unpacked = blocks.map(unpackBlock)
    for (const [key, ...items] of entries) {
      expect(unpacked[blockFor(key, first)]?.get(key)).toEqual(items)
    }
  })

  it('has no block for a key before the first', () => {
    expect(blockFor('a', first)).toBe(-1)
    expect(blockFor('a', [])).toBe(-1)
  })

  it('refuses a file that is cut short', () => {
    expect(() => openDictionary(file.slice(0, -5))).toThrow()
    expect(() => openDictionary(file.slice(0, 50))).toThrow()
  })
})
