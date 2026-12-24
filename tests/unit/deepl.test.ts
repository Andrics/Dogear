import { describe, expect, it, vi } from 'vitest'
import { askDeepL, looksLikeKey } from '../../desktop/deepl-request.js'

const free = '00000000-test-0000-0000-000000000000:fx'
const paid = '00000000-test-0000-0000-000000000000'
const what = { text: 'Hola', from: 'ES', to: 'EN-US' }
const answering = (status: number, body: unknown = {}) =>
  vi.fn(async (_url: string, _init: RequestInit) => Response.json(body, { status }))

describe('askDeepL', () => {
  it('asks the address that belongs to the key, and follows no redirects', async () => {
    const get = answering(200, { translations: [{ text: 'Hello' }] })
    expect(await askDeepL(free, what, get)).toEqual({ text: 'Hello' })
    await askDeepL(paid, what, get)
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      'https://api-free.deepl.com/v2/translate',
      'https://api.deepl.com/v2/translate',
    ])
    const init = get.mock.calls[0]?.[1]
    expect(init?.redirect).toBe('error')
    expect(JSON.parse(String(init?.body))).toEqual({
      text: ['Hola'],
      source_lang: 'ES',
      target_lang: 'EN-US',
    })
  })

  it('says what went wrong in one word', async () => {
    const problems = { 400: 'language', 403: 'key', 429: 'busy', 456: 'limit', 500: 'unreachable' }
    for (const [status, problem] of Object.entries(problems)) {
      expect(await askDeepL(free, what, answering(Number(status)))).toEqual({ problem })
    }
    expect(await askDeepL(free, what, answering(200))).toEqual({ problem: 'unreachable' })
  })

  it('never lets the text of an error out, since it could hold the key', async () => {
    const get = vi.fn(async () => {
      throw new Error(`Bad header ${free}`)
    })
    expect(await askDeepL(free, what, get)).toEqual({ problem: 'unreachable' })
  })

  it('sends nothing when it is not a key', async () => {
    const get = answering(200)
    expect(await askDeepL('key\nX-Other: 1', what, get)).toEqual({ problem: 'key' })
    expect(get).not.toHaveBeenCalled()
    expect([free, paid, '', 'a b', undefined].map(looksLikeKey)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ])
  })
})
