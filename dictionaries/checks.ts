/** Words that have to be found, bent ones among them, with something their meaning contains. */
export const CHECKS: Record<string, [text: string, meaning: string][]> = {
  ar: [['كتاب', 'book']],
  ca: [
    ['gos', 'dog'],
    ['gossos', 'dog'],
  ],
  zh: [
    ['学生', 'student'],
    ['學生', 'student'],
    ['图书馆', 'library'],
  ],
  cs: [
    ['pes', 'dog'],
    ['psa', 'dog'],
  ],
  da: [
    ['hund', 'dog'],
    ['hunden', 'dog'],
  ],
  nl: [
    ['hond', 'dog'],
    ['honden', 'dog'],
  ],
  en: [['dogs', 'canis familiaris']],
  fi: [
    ['koira', 'dog'],
    ['koiran', 'dog'],
  ],
  fr: [
    ['chien', 'dog'],
    ['mangeait', 'to eat'],
  ],
  de: [
    ['Hund', 'dog'],
    ['ging', 'to go'],
  ],
  el: [['σκύλος', 'dog']],
  he: [['כלב', 'dog']],
  hi: [['कुत्ता', 'dog']],
  hu: [
    ['kutya', 'dog'],
    ['kutyát', 'dog'],
  ],
  id: [['anjing', 'dog']],
  it: [
    ['cane', 'dog'],
    ['mangiava', 'to eat'],
  ],
  ja: [
    ['食べました', 'to eat'],
    ['いぬ', 'dog'],
    ['高くない', 'high'],
    ['勉強して', 'study'],
  ],
  ko: [['개', 'dog']],
  la: [
    ['canis', 'dog'],
    ['puellae', 'girl'],
  ],
  nb: [['hund', 'dog']],
  fa: [['سگ', 'dog']],
  pl: [
    ['pies', 'dog'],
    ['psa', 'dog'],
  ],
  pt: [
    ['cachorro', 'dog'],
    ['comiam', 'to eat'],
  ],
  ro: [['câine', 'dog']],
  ru: [
    ['собака', 'dog'],
    ['соба́ку', 'dog'],
  ],
  es: [
    ['perro', 'dog'],
    ['comían', 'to eat'],
  ],
  sv: [
    ['hund', 'dog'],
    ['hundar', 'dog'],
  ],
  tr: [
    ['köpek', 'dog'],
    ['evler', 'house'],
  ],
  uk: [['собака', 'dog']],
  vi: [['chó', 'dog']],
}
