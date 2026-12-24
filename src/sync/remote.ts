/** Where synced files are kept. Any file store that can refuse a stale write will do. */
export interface Remote {
  /** The current version of a file, or null when it doesn't exist. */
  version(path: string): Promise<string | null>
  read(path: string): Promise<{ data: Uint8Array; version: string } | null>
  /**
   * Replaces the given version, or creates the file when it is null. Returns the new
   * version, or null when someone else wrote first and nothing was changed.
   */
  replace(path: string, data: Uint8Array, version: string | null): Promise<string | null>
  /** Writes a file whatever is there. */
  put(path: string, data: Uint8Array): Promise<void>
  list(folder: string): Promise<{ path: string; modified: number }[]>
  remove(paths: string[]): Promise<void>
}

/** The connection was ended from the other side, so only connecting again helps. */
export class DisconnectedError extends Error {}
