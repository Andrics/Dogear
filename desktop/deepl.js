// Keeps the person's DeepL key. Only this part of the program can read it. The page can hand
// over a key, have it removed and ask for translations, but can never get the key back.
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, ipcMain, net, safeStorage } from 'electron'
import { askDeepL, looksLikeKey } from './deepl-request.js'

const place = () => join(app.getPath('userData'), 'deepl.key')

/** On Linux without a keyring, the system's encryption is only a disguise. */
function canEncrypt() {
  if (!safeStorage.isEncryptionAvailable()) return false
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'
}

async function readKey() {
  try {
    return safeStorage.decryptString(await readFile(place()))
  } catch {
    return null
  }
}

/** @param {string} key @param {{ text: string, from: string, to: string }} what */
const ask = (key, what) => askDeepL(key, what, (url, init) => net.fetch(url, init))

/** @type {Record<string, (value: any) => Promise<unknown>>} */
const actions = {
  saved: async () => (await readKey()) !== null,
  remove: () => rm(place(), { force: true }),
  async save(/** @type {unknown} */ value) {
    const key = typeof value === 'string' ? value.trim() : value
    if (!looksLikeKey(key)) return { problem: 'key' }
    if (!canEncrypt()) return { problem: 'storage' }
    const answer = await ask(key, { text: 'Hola', from: 'ES', to: 'EN-US' })
    if ('problem' in answer && answer.problem === 'key') return answer
    await writeFile(place(), safeStorage.encryptString(key), { mode: 0o600 })
    return answer
  },
  async translate(/** @type {any} */ { text, from, to }) {
    const key = await readKey()
    if (!key) return { problem: 'key' }
    return ask(key, { text: String(text), from: String(from), to: String(to) })
  },
}

/** Answers the page at `home`, and nothing else. @param {string} home */
export function listenForDeepL(home) {
  for (const [name, action] of Object.entries(actions)) {
    ipcMain.handle(`deepl:${name}`, async (event, value) => {
      if (!event.senderFrame?.url.startsWith(home)) return { problem: 'key' }
      try {
        return await action(value)
      } catch {
        // An error would reach the page and its console with whatever text it has.
        return { problem: 'storage' }
      }
    })
  }
}
