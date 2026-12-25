import { describe, expect, it } from 'vitest'
import { countWords } from '../../src/lib/lesson'
import { newTerm, type Status } from '../../src/lib/terms'

describe('countWords', () => {
  it('tells known, seen and unknown words apart, and leaves out ignored ones', () => {
    const saved = new Map(
      Object.entries({ sol: 5, mar: 1, luz: 4, Ana: 0 }).map(([text, status]) => [
        text,
        newTerm({ lang: 'es', text, parts: [text], status: status as Status }),
      ]),
    )
    expect(countWords(['sol', 'mar', 'luz', 'Ana', 'pan', 'té', 'sal'], saved)).toEqual({
      known: 1,
      seen: 2,
      unknown: 3,
    })
  })
})
