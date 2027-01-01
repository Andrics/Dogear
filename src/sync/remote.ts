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

/** The place for synced files has no room left. */
export class FullError extends Error {}

/** A lesson's synced audio or video. */
export interface StoredMedia {
  lessonId: string
  name: string
  path: string
  size: number
  /** Names exactly this content, also after the file was replaced. */
  version: string
  modified: number
}

/**
 * Where synced audio and videos are kept. They go up and come down in parts, to survive
 * interruptions.
 */
export interface MediaStore {
  /** What is there, for all lessons. */
  stored(folder: string): Promise<StoredMedia[]>
  remove(paths: string[]): Promise<void>
  /** Bytes left, or null when that can't be told. */
  room(): Promise<number | null>
  /** Starts an upload and returns its name. */
  begin(): Promise<string>
  /** Returns how much has arrived in all, or null when the upload is no longer known. */
  append(upload: string, offset: number, data: Blob): Promise<number | null>
  /** Puts the finished file in place and returns its version, or null as above. */
  finish(upload: string, offset: number, path: string): Promise<string | null>
  /** The content from the given place on, in pieces of any size. */
  download(version: string, from: number): AsyncIterable<Uint8Array>
}
