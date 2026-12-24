import { describe, expect, it } from 'vitest'
import { baseForms } from '../../src/lib/japanese'

describe('baseForms', () => {
  it.each([
    ['食べました', '食べる', 'v1'],
    ['食べられない', '食べる', 'v1'],
    ['見', '見る', 'v1'],
    ['読んでいる', '読む', 'v5'],
    ['読んでた', '読む', 'v5'],
    ['食べちゃった', '食べる', 'v1'],
    ['行かなかった', '行く', 'v5'],
    ['行って', '行く', 'v5'],
    ['思った', '思う', 'v5'],
    ['泳いだ', '泳ぐ', 'v5'],
    ['書いてください', '書く', 'v5'],
    ['話せる', '話す', 'v5'],
    ['飲みたくない', '飲む', 'v5'],
    ['見せてもらった', '見せる', 'v1'],
    ['した', 'する', 'vs'],
    ['勉強しています', '勉強', 'vs'],
    ['来なければ', '来る', 'vk'],
    ['きました', 'くる', 'vk'],
    ['高くて', '高い', 'adj'],
    ['美味しかった', '美味しい', 'adj'],
    ['高すぎる', '高い', 'adj'],
  ])('%s comes from %s', (text, word, kind) => {
    expect(baseForms(text)).toContainEqual({ word, kind })
  })

  it('starts with the text itself', () => {
    expect(baseForms('犬')[0]).toEqual({ word: '犬', kind: '' })
  })

  it.each(['', 'た', 'て', 'ない', 'られられられられられ'])('ends for odd text: %s', (text) => {
    expect(baseForms(text).length).toBeLessThan(200)
  })
})
