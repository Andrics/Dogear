import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  type CommonWords,
  difficultyOf,
  GROUPS,
  hasLevels,
  levelFor,
  readCommonWords,
  readingOf,
  scoreOf,
} from '../../src/lib/difficulty'
import { LANGUAGES } from '../../src/lib/languages'

const lists = new Map<string, CommonWords>()
function common(lang: string): CommonWords {
  const found =
    lists.get(lang) ?? readCommonWords(readFileSync(`src/data/levels/${lang}.txt`, 'utf8'))
  lists.set(lang, found)
  return found
}
const score = (text: string, lang: string, captions = false) => {
  const reading = readingOf(text, lang, common(lang), captions)
  if (typeof reading === 'string') throw new Error(`No level: ${reading}`)
  return scoreOf(reading, common(lang))
}

const EASY: Record<string, string> = {
  en: 'I have a dog. He is big. We go to the park. My friend is there. She has a cat. The cat is small. We play and we eat. The sun is out today. I am happy. My mother calls us. We go home now. The dog is tired. He sleeps on my bed. I read a book. Then I sleep too. Good night, my dog.',
  es: 'Tengo un perro. Es muy grande. Vamos al parque. Mi amiga está allí. Ella tiene un gato. El gato es pequeño. Jugamos y comemos. Hoy hace sol. Estoy feliz. Mi madre nos llama. Ahora vamos a casa. El perro está cansado. Duerme en mi cama. Yo leo un libro. Después duermo también. Buenas noches, mi perro. Mañana vamos al parque otra vez.',
  ja: '私は犬がいます。犬は大きいです。公園に行きます。友達がいます。友達は猫がいます。猫は小さいです。一緒に遊びます。今日はいい天気です。私はうれしいです。母が呼びます。家に帰ります。犬は寝ます。私は本を読みます。それから私も寝ます。おやすみなさい。',
  zh: '我有一只狗。它很大。我们去公园。我的朋友在那里。她有一只猫。猫很小。我们一起玩，一起吃。今天天气很好。我很高兴。妈妈叫我们。我们现在回家。狗累了。它在我的床上睡觉。我看书。然后我也睡觉。晚安，我的狗。明天我们再去公园玩。我的朋友也来。我们很喜欢那个公园。你也来吗？',
}
const HARD: Record<string, string> = {
  en: 'The constitutional tribunal unanimously repudiated the contested amendment, reasoning that its indiscriminate curtailment of parliamentary oversight contravened foundational principles of accountability enshrined in earlier jurisprudence. Commentators nevertheless cautioned that the ruling, however meticulously substantiated, would exacerbate antagonism between the judiciary and an increasingly belligerent executive, whose adherents have repeatedly insinuated that magistrates harbour partisan allegiances incompatible with their ostensibly impartial mandate.',
  es: 'El tribunal constitucional repudió por unanimidad la controvertida enmienda, argumentando que su indiscriminada restricción de la supervisión parlamentaria contravenía principios fundamentales consagrados en la jurisprudencia anterior. Los comentaristas advirtieron, no obstante, que la sentencia, aunque minuciosamente fundamentada, exacerbaría el antagonismo entre la judicatura y un poder ejecutivo cada vez más beligerante, cuyos partidarios han insinuado reiteradamente que los magistrados albergan lealtades partidistas incompatibles con su mandato.',
  ja: '憲法裁判所は、議会による監督を無差別に制限する修正条項が、従来の判例において確立された説明責任の基本原則に抵触するとの見解を示し、全会一致で当該条項を無効と判断した。一方、有識者の間では、綿密な論証に基づく判決であるとはいえ、司法府と対決姿勢を強める行政府との対立が一層深刻化するのではないかとの懸念が根強く、今後の動向が注視されている。',
  zh: '宪法法院一致裁定，该修正案对议会监督权的肆意限制违背了既往判例所确立的问责制基本原则，因而宣告其无效。然而评论人士告诫说，尽管该判决论证缜密，却势必加剧司法机构与日益咄咄逼人的行政当局之间的对立，后者的拥护者屡次影射法官怀有与其公正职责不相容的党派倾向，令公众对司法独立的信心遭受侵蚀。',
}

describe('the word lists', () => {
  it('are there for every language that has levels, and only for those', () => {
    const files = readdirSync('src/data/levels').filter((f) => f.endsWith('.txt'))
    const wanted = LANGUAGES.map((l) => l.code).filter(hasLevels)
    expect(files.sort()).toEqual(wanted.map((code) => `${code}.txt`).sort())
    for (const code of wanted) {
      const { groups, news } = common(code)
      expect(groups.size, code).toBeGreaterThanOrEqual(8000)
      expect(Math.max(...groups.values()), code).toBe(GROUPS.length - 1)
      for (const n of [...news.rarity, ...news.length]) expect(n, code).toBeGreaterThan(0)
    }
  })
})

describe('difficultyOf', () => {
  it.each(Object.keys(EASY))('tells an easy text from a hard one in %s', (lang) => {
    expect(difficultyOf(EASY[lang] as string, lang, common(lang))).toBeLessThanOrEqual(2)
    expect(difficultyOf(HARD[lang] as string, lang, common(lang))).toBe(5)
  })

  it('gives no level to a text that is too short or has no full stops', () => {
    expect(difficultyOf('Tengo un perro.', 'es', common('es'))).toBe('short')
    expect(difficultyOf('', 'es', common('es'))).toBe('short')
    expect(difficultyOf('tengo un perro '.repeat(50), 'es', common('es'))).toBe('sentences')
  })

  it('reads subtitles as the sentences they were cut from', () => {
    const lines = (HARD.en as string).replace(/(.{20,40}) /g, '$1\n')
    expect(lines.split('\n').length).toBeGreaterThan(10)
    expect(score(lines, 'en', true)).toBeCloseTo(score(HARD.en as string, 'en'), 1)
    expect(score(lines, 'en')).toBeLessThan(score(lines, 'en', true) - 1)
    const japanese = (HARD.ja as string).replace(/(.{12})/g, '$1\n')
    expect(score(japanese, 'ja', true)).toBeCloseTo(score(HARD.ja as string, 'ja'), 1)
  })

  it("doesn't take names for rare words", () => {
    const easy = EASY.en as string
    const named = score(easy.replaceAll('dog', 'Xanthippe'), 'en')
    expect(named).toBeCloseTo(score(easy, 'en'), 0)
    expect(score(easy.replaceAll('dog', 'xanthippe'), 'en')).toBeGreaterThan(named + 0.2)
  })

  it('knows traditional Chinese as well as simplified', () => {
    const traditional =
      '我有一隻狗。牠很大。我們去公園。我的朋友在那裡。她有一隻貓。貓很小。我們一起玩，一起吃。今天天氣很好。我很高興。媽媽叫我們。我們現在回家。狗累了。牠在我的床上睡覺。我看書。然後我也睡覺。晚安，我的狗。明天我們再去公園玩。我的朋友也來。我們很喜歡那個公園。你也來嗎？'
    expect(score(traditional, 'zh')).toBeCloseTo(score(EASY.zh as string, 'zh'), 0)
  })

  it('reads only parts of a whole book, and finds about the same', () => {
    const book = Array.from({ length: 3000 }, () => EASY.en).join('\n')
    const start = performance.now()
    expect(score(book, 'en')).toBeCloseTo(score(EASY.en as string, 'en'), 1)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

it('puts a score in one of five levels', () => {
  expect([-3, 1.5, 3, 4, 9].map(levelFor)).toEqual([1, 2, 3, 4, 5])
})
