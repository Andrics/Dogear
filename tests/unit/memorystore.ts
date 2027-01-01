import type { MediaStore, StoredMedia } from '../../src/sync/remote'

export const MB = 1024 * 1024

/** Dropbox's behavior for large files, in memory. */
export class MemoryStore implements MediaStore {
  files = new Map<string, { data: Blob; version: string; modified: number }>()
  uploads = new Map<string, Blob>()
  free: number | null = null
  sent = 0
  got = 0
  private count = 0
  /** Runs before each piece moves, and may throw to stand in for a lost connection. */
  hiccup: (moved: number) => Promise<void> | void = () => {}

  async stored(folder = '/videos') {
    return [...this.files].flatMap(([path, { data, version, modified }]): StoredMedia[] => {
      if (!path.startsWith(`${folder}/`)) return []
      const [, , lessonId = '', name = ''] = path.split('/')
      return [{ lessonId, name, path: path.toLowerCase(), size: data.size, version, modified }]
    })
  }
  async remove(paths: string[]) {
    for (const key of this.files.keys()) {
      if (paths.some((p) => `${key.toLowerCase()}/`.startsWith(`${p}/`))) this.files.delete(key)
    }
  }
  async room() {
    return this.free
  }
  async begin() {
    const name = `upload${++this.count}`
    this.uploads.set(name, new Blob())
    return name
  }
  async append(upload: string, offset: number, data: Blob) {
    await this.hiccup(this.sent)
    const held = this.uploads.get(upload)
    if (!held) return null
    if (held.size !== offset) return held.size
    this.sent += data.size
    this.uploads.set(upload, new Blob([held, data]))
    return offset + data.size
  }
  async finish(upload: string, _offset: number, path: string) {
    const data = this.uploads.get(upload)
    if (!data) return null
    this.uploads.delete(upload)
    const version = `rev${++this.count}`
    this.files.set(path, { data, version, modified: Date.now() })
    return version
  }
  async *download(version: string, from: number) {
    const file = [...this.files.values()].find((f) => f.version === version)
    if (!file) throw new Error('missing')
    const bytes = new Uint8Array(await file.data.arrayBuffer())
    for (let at = from; at < bytes.length; at += MB) {
      await this.hiccup(this.got)
      const piece = bytes.slice(at, at + MB)
      this.got += piece.length
      yield piece
    }
  }
}
