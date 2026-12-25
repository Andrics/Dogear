import type { Remote } from '../../src/sync/remote'

/** Keeps files in memory and refuses stale writes, like the real thing. */
export class MemoryRemote implements Remote {
  files = new Map<string, { data: Uint8Array; version: string; modified: number }>()
  writes = 0
  /** Runs just before the next write of the state, to stand in for another device. */
  interrupt: (() => Promise<unknown>) | null = null

  async version(path: string) {
    return this.files.get(path)?.version ?? null
  }
  async read(path: string) {
    return this.files.get(path) ?? null
  }
  async put(path: string, data: Uint8Array) {
    this.files.set(path, { data, version: String(++this.writes), modified: Date.now() })
  }
  async replace(path: string, data: Uint8Array, version: string | null) {
    const interrupt = this.interrupt
    this.interrupt = null
    await interrupt?.()
    if ((await this.version(path)) !== version) return null
    await this.put(path, data)
    return this.version(path)
  }
  async list(folder: string) {
    return [...this.files]
      .filter(([path]) => path.startsWith(`${folder}/`))
      .map(([path, { modified }]) => ({ path, modified }))
  }
  async remove(paths: string[]) {
    for (const path of paths) this.files.delete(path)
  }
}
