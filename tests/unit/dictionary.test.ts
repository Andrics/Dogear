import { describe, expect, it, vi } from 'vitest'
import { lookUp, parseWiktionary, plainText, translate } from '../../src/lib/dictionary'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

// Shaped like real answers from the service.
const PERROS = {
  pt: [{ partOfSpeech: 'Noun', language: 'Portuguese', definitions: [{ definition: 'wrong' }] }],
  es: [
    {
      partOfSpeech: 'Noun',
      language: 'Spanish',
      definitions: [
        {
          definition:
            '<span class="form-of-definition"><a href="/wiki/Appendix:Glossary#plural_number">plural</a> of <span class="form-of-definition-link"><i lang="es"><a href="/wiki/perro#Spanish">perro</a></i></span></span>',
        },
      ],
    },
  ],
}
const PERRO = {
  es: [
    {
      partOfSpeech: 'Noun',
      language: 'Spanish',
      definitions: [{ definition: '<a href="/wiki/dog">dog</a>' }, { definition: '' }],
    },
  ],
}

describe('plainText', () => {
  it('drops markup, styles and scripts', () => {
    expect(plainText('<style>.a{}</style><b>to</b>\n eat<script>alert(1)</script>')).toBe('to eat')
  })
})

describe('parseWiktionary', () => {
  it('reads only the section of the language', () => {
    expect(parseWiktionary(PERROS, 'es')).toEqual({
      senses: [{ partOfSpeech: 'Noun', definitions: ['plural of perro'] }],
      base: 'perro',
    })
  })

  it('reads Norwegian from any of its sections', () => {
    const entry = [{ partOfSpeech: 'Noun', definitions: [{ definition: 'dog' }] }]
    expect(parseWiktionary({ no: entry }, 'nb').senses).toHaveLength(1)
  })

  it.each([null, 'x', {}, { es: 'x' }, { es: [null, {}] }])('survives odd data: %j', (data) => {
    expect(parseWiktionary(data, 'es').senses).toEqual([])
  })
})

describe('lookUp', () => {
  it('follows an inflected form to its base', async () => {
    const get = vi.fn(async (url: string) => json(url.endsWith('/perros') ? PERROS : PERRO))
    const found = await lookUp('Perros', 'perros', 'es', get)
    expect(found.word).toBe('perros')
    expect(found.base).toEqual({
      word: 'perro',
      senses: [{ partOfSpeech: 'Noun', definitions: ['dog'] }],
    })
  })

  it('tries German nouns with a capital first', async () => {
    const get = vi.fn(async (_url: string) =>
      json({ de: [{ partOfSpeech: 'Noun', definitions: [{ definition: 'dog' }] }] }),
    )
    expect((await lookUp('Hund', 'hund', 'de', get)).word).toBe('Hund')
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('gives no senses for an unknown word', async () => {
    const found = await lookUp('zzz', 'zzz', 'es', async () => json({}, 404))
    expect(found.senses).toEqual([])
  })

  it('reports a server that is down', async () => {
    await expect(lookUp('a', 'a', 'es', async () => json({}, 500))).rejects.toThrow(/500/)
  })
})

describe('translate', () => {
  it('returns the translation', async () => {
    const get = vi.fn(async (_url: string) =>
      json({ responseStatus: 200, responseData: { translatedText: 'I&#39;m here' } }),
    )
    expect(await translate('在这里', 'zh', 'en', get)).toBe("I'm here")
    expect(get.mock.calls[0]?.[0]).toContain('langpair=zh-CN%7Cen')
  })

  it('does not pass off an error message as a translation', async () => {
    const get = async () =>
      json({ responseStatus: '403', responseData: { translatedText: 'INVALID LANGUAGE PAIR' } })
    await expect(translate('hola', 'es', 'en', get)).rejects.toThrow(/couldn't translate/)
  })

  it('does not send text the service would refuse', async () => {
    const get = vi.fn()
    await expect(translate('é'.repeat(251), 'fr', 'en', get)).rejects.toThrow(/too long/)
    expect(get).not.toHaveBeenCalled()
  })
})
