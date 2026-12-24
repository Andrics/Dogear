import {
  packDictionary,
  type Reference,
  type StoredEntry,
  type StoredItem,
  type StoredWord,
} from '../src/lib/dictfile.ts'
import { dictionaryKey } from '../src/lib/text.ts'

/** Gathers the words of one language before they are packed into a file. */
export class Collection {
  readonly lang: string
  size = 0
  private words = new Map<string, StoredWord[]>()
  /** Explains only which form of another word it is, so it goes below that word. */
  private forms = new Map<string, StoredWord[]>()
  private references = new Map<string, Reference[]>()

  constructor(lang: string) {
    this.lang = lang
  }

  /** Adds a word. Better known words have to come first. */
  add(word: StoredWord): Reference {
    const key = dictionaryKey(word.w, this.lang)
    const there = this.words.get(key)
    if (there) there.push(word)
    else this.words.set(key, [word])
    this.size++
    return [key, (there?.length ?? 1) - 1]
  }

  addForm(text: string, form: StoredWord) {
    const key = dictionaryKey(text, this.lang)
    const there = this.forms.get(key)
    if (!there) this.forms.set(key, [form])
    else if (there.length < 3) there.push(form)
  }

  /** Lets a word be found under another spelling or form. */
  refer(text: string, [target, index]: Reference) {
    const key = dictionaryKey(text, this.lang)
    if (!key || key === target) return
    const there = this.references.get(key)
    if (!there) this.references.set(key, [index === undefined ? [target] : [target, index]])
    else if (!there.some((r) => r[0] === target && r[1] === index)) {
      there.push(index === undefined ? [target] : [target, index])
    }
  }

  pack(): Uint8Array {
    const entries: StoredEntry[] = []
    const keys = new Set([...this.words.keys(), ...this.forms.keys()])
    const collect = (key: string) => {
      // Something that is explained nowhere is no use.
      const references = (this.references.get(key) ?? []).filter(([to]) => this.words.has(to))
      const items: StoredItem[] = [
        ...(this.words.get(key) ?? []),
        ...references,
        ...(this.forms.get(key) ?? []),
      ]
      if (key && items.length > 0) entries.push([key, ...items])
    }
    for (const key of keys) collect(key)
    for (const key of this.references.keys()) if (!keys.has(key)) collect(key)
    return packDictionary(this.lang, this.size, entries)
  }
}
