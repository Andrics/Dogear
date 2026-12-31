// Chinese needs tables that nobody else does, so they are only read while learning Chinese.
type Tables = typeof import('./chinese.ts') & typeof import('./spoken.ts')

let tables: Tables | null = null

/** Has to be done before Chinese words are shown or compared. Everything after it is instant. */
export async function loadHanzi() {
  // Without the tables, Chinese is shown and compared as it was written.
  tables ??= await Promise.all([import('./chinese.ts'), import('./spoken.ts')]).then(
    ([chinese, spoken]) => ({ ...chinese, ...spoken }),
    () => null,
  )
}

export const hanzi = () => tables

/** The same for 學生 and 学生, to compare words with. Only for comparing, never to be stored. */
export const foldHanzi = (text: string) => tables?.fold(text) ?? text
