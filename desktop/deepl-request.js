// Talking to DeepL. Whatever goes wrong comes back as one word, never as an error whose text
// could carry the key.

/** @typedef {'key' | 'limit' | 'busy' | 'language' | 'unreachable' | 'storage'} Problem */
/** @typedef {{ text: string } | { problem: Problem }} Answer */

/** Keys of free accounts end in :fx, and only work at their own address. @param {string} key */
const address = (key) =>
  `https://${key.endsWith(':fx') ? 'api-free' : 'api'}.deepl.com/v2/translate`

/** @param {unknown} key @returns {key is string} */
export const looksLikeKey = (key) => typeof key === 'string' && /^[\w-]{8,100}(:fx)?$/.test(key)

/**
 * @param {string} key
 * @param {{ text: string, from: string, to: string }} what
 * @param {(url: string, init: RequestInit) => Promise<Response>} fetch
 * @returns {Promise<Answer>}
 */
export async function askDeepL(key, { text, from, to }, fetch) {
  if (!looksLikeKey(key)) return { problem: 'key' }
  try {
    const response = await fetch(address(key), {
      method: 'POST',
      headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: [text], source_lang: from, target_lang: to }),
      // The key must never follow a redirect to another address.
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
    if (response.status === 403) return { problem: 'key' }
    if (response.status === 456) return { problem: 'limit' }
    if (response.status === 400) return { problem: 'language' }
    if (response.status === 429 || response.status === 529) return { problem: 'busy' }
    if (!response.ok) return { problem: 'unreachable' }
    const translated = (await response.json())?.translations?.[0]?.text
    return typeof translated === 'string' ? { text: translated } : { problem: 'unreachable' }
  } catch {
    return { problem: 'unreachable' }
  }
}
