import {
  DisconnectedError,
  FullError,
  type Remote,
  type StoredVideo,
  type VideoStore,
} from './remote'

// Dropbox lets an app without a server sign people in: the person copies a code from
// Dropbox into the app, and only the app that asked can use it. The app sees nothing but
// its own folder. https://docs.dropboxapi.com/dropbox-api/docs/oauth

type Fetch = typeof fetch

const TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token'

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

/** The secret that ties a code to this device. */
export function createVerifier(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(48)))
}

export async function authorizeUrl(appKey: string, verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const query = new URLSearchParams({
    client_id: appKey,
    response_type: 'code',
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: 'S256',
    token_access_type: 'offline',
  })
  return `https://www.dropbox.com/oauth2/authorize?${query}`
}

/** Trades the copied code for a lasting token. */
export async function redeemCode(
  appKey: string,
  verifier: string,
  code: string,
  get: Fetch = (...args) => fetch(...args),
): Promise<string> {
  const response = await get(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: code.trim(),
      client_id: appKey,
      code_verifier: verifier,
    }),
  })
  if (response.status >= 400 && response.status < 500) {
    throw new Error("Dropbox didn't accept that code. Get a new one and paste all of it.")
  }
  const token = response.ok ? (await response.json())?.refresh_token : null
  if (typeof token !== 'string') throw new Error("Dropbox isn't answering. Try again later.")
  return token
}

/** Headers can't hold every character, and names of videos have all kinds. */
const headerJson = (value: unknown) =>
  JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )

const CONTENT = 'https://content.dropboxapi.com/2/files'
export const VIDEOS = '/videos'

export class DropboxRemote implements Remote, VideoStore {
  private access = ''
  private expires = 0

  constructor(
    private appKey: string,
    private refreshToken: string,
    private get: Fetch = (...args) => fetch(...args),
  ) {}

  private async token(): Promise<string> {
    if (Date.now() < this.expires) return this.access
    const response = await this.get(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: this.refreshToken,
        client_id: this.appKey,
      }),
    })
    if (response.status === 400 || response.status === 401) {
      throw new DisconnectedError('Dropbox was disconnected. Connect it again to keep syncing.')
    }
    if (!response.ok) throw new Error("Dropbox isn't answering. Syncing will be tried again later.")
    const answer = await response.json()
    this.access = answer.access_token
    // Renewed a minute early, so it never runs out on the way.
    this.expires = Date.now() + (answer.expires_in - 60) * 1000
    return this.access
  }

  /** Sends a request, signing in again once if the token was turned down. */
  private async send(url: string, headers: Record<string, string>, body?: BodyInit) {
    for (let attempt = 0; ; attempt++) {
      const response = await this.get(url, {
        method: 'POST',
        headers: { ...headers, Authorization: `Bearer ${await this.token()}` },
        ...(body !== undefined && { body }),
      })
      if (response.status === 401 && attempt === 0) {
        this.expires = 0
        continue
      }
      return response
    }
  }

  private call(endpoint: string, args: unknown) {
    return this.send(
      `https://api.dropboxapi.com/2/${endpoint}`,
      { 'Content-Type': 'application/json' },
      JSON.stringify(args),
    )
  }

  private sendContent(endpoint: string, args: unknown, data: BodyInit) {
    return this.send(
      `${CONTENT}/${endpoint}`,
      { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': headerJson(args) },
      data,
    )
  }

  private upload(path: string, data: Uint8Array, mode: unknown) {
    return this.sendContent('upload', { path, mode, mute: true }, data as Uint8Array<ArrayBuffer>)
  }

  async version(path: string) {
    const response = await this.call('files/get_metadata', { path })
    if (await isMissing(response)) return null
    return (await response.json()).rev as string
  }

  async read(path: string) {
    const response = await this.send(`${CONTENT}/download`, {
      'Dropbox-API-Arg': headerJson({ path }),
    })
    if (await isMissing(response)) return null
    const { rev } = JSON.parse(response.headers.get('dropbox-api-result') ?? '{}')
    if (typeof rev !== 'string') throw new Error('Dropbox gave an answer Dogear cannot read.')
    return { data: new Uint8Array(await response.arrayBuffer()), version: rev }
  }

  async replace(path: string, data: Uint8Array, version: string | null) {
    const mode = version === null ? 'add' : { '.tag': 'update', update: version }
    const response = await this.upload(path, data, mode)
    if (response.status === 409 && (await reason(response)).startsWith('path/conflict')) return null
    await check(response)
    return (await response.json()).rev as string
  }

  async put(path: string, data: Uint8Array) {
    await check(await this.upload(path, data, 'overwrite'))
  }

  private async files(folder: string, recursive = false): Promise<Entry[]> {
    const files: Entry[] = []
    let response = await this.call('files/list_folder', { path: folder, limit: 2000, recursive })
    if (await isMissing(response)) return files
    for (;;) {
      const page = await response.json()
      files.push(...page.entries.filter((e: Entry) => e['.tag'] === 'file'))
      if (!page.has_more) return files
      response = await this.call('files/list_folder/continue', { cursor: page.cursor })
      await check(response)
    }
  }

  async list(folder: string) {
    const files = await this.files(folder)
    return files.map((f) => ({ path: f.path_lower, modified: Date.parse(f.server_modified) }))
  }

  async videos() {
    const files = await this.files(VIDEOS, true)
    return files.flatMap((f): StoredVideo[] => {
      const [, , lessonId, name] = f.path_lower.split('/')
      if (!lessonId || !name) return []
      return [
        {
          lessonId,
          name: f.name,
          path: f.path_lower,
          size: f.size,
          version: f.rev,
          modified: Date.parse(f.server_modified),
        },
      ]
    })
  }

  async room() {
    const response = await this.send('https://api.dropboxapi.com/2/users/get_space_usage', {})
    // Only for a warning ahead of time, so any failure just means there is none.
    const answer = response.ok ? await response.json() : null
    const allocated = answer?.allocation?.allocated
    return typeof allocated === 'number' ? Math.max(0, allocated - answer.used) : null
  }

  async begin() {
    const response = await this.sendContent('upload_session/start', { close: false }, new Blob())
    await check(response)
    return (await response.json()).session_id as string
  }

  async append(upload: string, offset: number, data: Blob) {
    const cursor = { session_id: upload, offset }
    const response = await this.sendContent(
      'upload_session/append_v2',
      { cursor, close: false },
      data,
    )
    if (response.status === 409) {
      const { error } = await response.json()
      return typeof error?.correct_offset === 'number' ? (error.correct_offset as number) : null
    }
    await check(response)
    return offset + data.size
  }

  async finish(upload: string, offset: number, path: string) {
    const response = await this.sendContent(
      'upload_session/finish',
      {
        cursor: { session_id: upload, offset },
        commit: { path, mode: 'overwrite', mute: true },
      },
      new Blob(),
    )
    if (response.status === 409 && (await reason(response)).startsWith('lookup_failed')) return null
    await check(response)
    return (await response.json()).rev as string
  }

  async *download(version: string, from: number) {
    const response = await this.send(`${CONTENT}/download`, {
      'Dropbox-API-Arg': headerJson({ path: `rev:${version}` }),
      ...(from > 0 && { Range: `bytes=${from}-` }),
    })
    await check(response)
    // A server may send everything anyway. Then what is already here gets skipped.
    let skip = response.status === 206 ? 0 : from
    const reader = response.body?.getReader()
    if (!reader) return
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        if (skip < value.length) yield value.subarray(skip)
        skip = Math.max(0, skip - value.length)
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  }

  async remove(paths: string[]) {
    for (let i = 0; i < paths.length; i += 1000) {
      const entries = paths.slice(i, i + 1000).map((path) => ({ path }))
      await check(await this.call('files/delete_batch', { entries }))
    }
  }

  /** Ends the connection on Dropbox's side too. */
  async revoke() {
    await this.send('https://api.dropboxapi.com/2/auth/token/revoke', {})
  }
}

interface Entry {
  '.tag': string
  name: string
  path_lower: string
  rev: string
  size: number
  server_modified: string
}

async function reason(response: Response): Promise<string> {
  const answer = await response
    .clone()
    .json()
    .catch(() => null)
  return typeof answer?.error_summary === 'string' ? answer.error_summary : ''
}

/** Whether the file or folder doesn't exist. Any other failure is thrown. */
async function isMissing(response: Response): Promise<boolean> {
  if (response.status === 409 && (await reason(response)).startsWith('path/not_found')) return true
  await check(response)
  return false
}

async function check(response: Response) {
  if (response.ok) return
  if (response.status === 401) {
    throw new DisconnectedError('Dropbox was disconnected. Connect it again to keep syncing.')
  }
  if ((await reason(response)).includes('insufficient_space')) {
    throw new FullError('Your Dropbox is full, so your latest changes are only on this device.')
  }
  throw new Error("Dropbox isn't answering. Syncing will be tried again later.")
}
