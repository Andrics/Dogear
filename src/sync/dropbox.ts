import { DisconnectedError, type Remote } from './remote'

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

export class DropboxRemote implements Remote {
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

  private upload(path: string, data: Uint8Array, mode: unknown) {
    return this.send(
      'https://content.dropboxapi.com/2/files/upload',
      {
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({ path, mode, mute: true }),
      },
      data as Uint8Array<ArrayBuffer>,
    )
  }

  async version(path: string) {
    const response = await this.call('files/get_metadata', { path })
    if (await isMissing(response)) return null
    return (await response.json()).rev as string
  }

  async read(path: string) {
    const response = await this.send('https://content.dropboxapi.com/2/files/download', {
      'Dropbox-API-Arg': JSON.stringify({ path }),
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

  async list(folder: string) {
    const files: { path: string; modified: number }[] = []
    let response = await this.call('files/list_folder', { path: folder, limit: 2000 })
    if (await isMissing(response)) return files
    for (;;) {
      const page = await response.json()
      for (const entry of page.entries) {
        if (entry['.tag'] !== 'file') continue
        files.push({ path: entry.path_lower, modified: Date.parse(entry.server_modified) })
      }
      if (!page.has_more) return files
      response = await this.call('files/list_folder/continue', { cursor: page.cursor })
      await check(response)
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
    throw new Error('Your Dropbox is full, so your latest changes are only on this device.')
  }
  throw new Error("Dropbox isn't answering. Syncing will be tried again later.")
}
