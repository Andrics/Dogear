// Japanese puts a full stop inside a quote, so 「行く。」と言った looks like two sentences
// when it is one. This puts the pieces of such a sentence back together.

// What makes a quote part of the sentence after it. The longer words only start alike.
const QUOTED = /^(?:と(?!ても|ころ|き|りあえず|にかく|もだち|なり|もに)|って|なんて|などと)/
// The same after a bare "！", where a new sentence is far more likely.
const EXCLAIMED = /^(?:と|って)(?:[、思言い聞叫答感考書]|いう)/
const CLOSED = /[」』）]\s*$/
/** A longer speech stays split, since a whole one is too much to read as one sentence. */
const LONGEST = 160

/** How many quotes are still open at the end. */
function depth(text: string): number {
  let open = 0
  for (const c of text) {
    if ('「『（'.includes(c)) open++
    else if ('」』）'.includes(c)) open = Math.max(0, open - 1)
  }
  return open
}

/** A quote right after another one leaves its opening mark at the end of that one. */
function moveOpenings(pieces: string[]): string[] {
  let opening = ''
  return pieces.map((piece, i) => {
    const text = opening + piece
    opening = i + 1 < pieces.length ? (/[「『（]+$/.exec(text)?.[0] ?? '') : ''
    return text.slice(0, text.length - opening.length)
  })
}

export function joinQuotes(split: string[]): string[] {
  const pieces = moveOpenings(split)
  const out: string[] = []
  for (let i = 0; i < pieces.length; i++) {
    let text = pieces[i] as string
    if (depth(text) > 0) {
      // Takes in the rest of the quote, when the quote is only a part of a sentence.
      let whole = text
      let end = i
      while (depth(whole) > 0 && whole.length <= LONGEST && end + 1 < pieces.length) {
        whole += pieces[++end]
      }
      const part = !/^\s*[「『（]/.test(text) || QUOTED.test(pieces[end + 1] ?? '')
      if (depth(whole) === 0 && whole.length <= LONGEST && part) {
        text = whole
        i = end
      }
    }
    const last = out.at(-1)
    const goesOn =
      last !== undefined &&
      last.length + text.length <= LONGEST &&
      (CLOSED.test(last) ? QUOTED : /[！？!?]$/.test(last) ? EXCLAIMED : null)?.test(text)
    if (goesOn) out[out.length - 1] = last + text
    else out.push(text)
  }
  return out
}
