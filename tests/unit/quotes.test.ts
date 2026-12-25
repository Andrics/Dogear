import { describe, expect, it } from 'vitest'
import { parseText } from '../../src/lib/text'

const sentences = (text: string) =>
  parseText(text, 'ja').flatMap((p) => p.sentences.map((s) => s.text))

describe('Japanese quotes', () => {
  it.each([
    '「もう行くよ。」と彼は言った。',
    '彼は「行く。明日行く。」と言って、立った。',
    '「本当？」って聞いた。',
    'すごい！と思った。',
    '『「はい。」と答えた。』と書いてある。',
  ])('keeps %s whole', (text) => {
    expect(sentences(text)).toEqual([text])
  })

  it.each([
    [['「行こう。」', '「うん。」', '二人は歩いた。']],
    [['「行こう。', '早く。」', '二人は歩いた。']],
    [['「行こう。」', 'とても寒い日だった。']],
    [['すごい！', 'とても大きい。']],
    [['「終わらない。', '次の文。', 'その次。']],
  ])('still splits %j', (parts) => {
    expect(sentences(parts.join(''))).toEqual(parts)
  })

  it('does not make one sentence of a long speech', () => {
    const speech = `彼は「${'これはとても長い話です。'.repeat(30)}」と言った。`
    const found = sentences(speech)
    expect(found.join('')).toBe(speech)
    expect(found.length).toBeGreaterThan(20)
  })
})
