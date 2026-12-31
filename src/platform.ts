import { App } from '@capacitor/app'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

/** True in the Android app, false in a browser. */
export const isNative = Capacitor.isNativePlatform()

/** True in the desktop program, which shows the app from its own address. */
export const isDesktop = window.location.protocol === 'app:'

/**
 * File types to offer when choosing a file. Android hides files whose type it doesn't
 * know, subtitles among them, so the app there shows everything.
 */
export function accept(types: string): string | undefined {
  return isNative ? undefined : types
}

/** Lets the person choose a file. Undefined when they change their mind. */
export function chooseFile(types: string): Promise<File | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = types
    input.onchange = () => resolve(input.files?.[0])
    input.oncancel = () => resolve(undefined)
    input.click()
  })
}

/** The same for several files at once. None when they change their mind. */
export function chooseFiles(types: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = accept(types) ?? ''
    input.onchange = () => resolve([...(input.files ?? [])])
    input.oncancel = () => resolve([])
    input.click()
  })
}

/** Downloads a text file, or offers it to other apps through Android's share sheet. */
export async function saveFile(name: string, content: string, type: string) {
  if (isNative) {
    const { uri } = await Filesystem.writeFile({
      path: name,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    })
    try {
      await Share.share({ title: name, files: [uri] })
    } catch (error) {
      // Closing the share sheet counts as an error there, but nothing went wrong.
      if (!/cancel/i.test(String((error as Error)?.message))) throw error
    }
    return
  }
  download(name, new Blob([content], { type }))
}

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

interface FilesPlugin {
  /** Asks where to save. No address when the person changes their mind. */
  create(options: { name: string }): Promise<{ uri?: string }>
  /** Adds a part, as base64. */
  write(options: { uri: string; data: string }): Promise<void>
  finish(): Promise<void>
  discard(options: { uri: string }): Promise<void>
}
const Files = registerPlugin<FilesPlugin>('Files')

// A multiple of three, so that only the last part has padding.
const PART = 3 * 256 * 1024

const base64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^.*?,/, ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/**
 * Saves a file of any size. Android asks for a place first. True once it's known to be saved
 * there: elsewhere the browser or Windows takes over, and shows that by itself.
 */
export async function saveBlob(name: string, blob: Blob): Promise<boolean> {
  if (!isNative) {
    download(name, blob)
    return false
  }
  const { uri } = await Files.create({ name })
  if (!uri) return false
  try {
    for (let at = 0; at < blob.size; at += PART) {
      await Files.write({ uri, data: await base64(blob.slice(at, at + PART)) })
    }
    await Files.finish()
  } catch (error) {
    await Files.discard({ uri }).catch(() => {})
    throw error
  }
  return true
}

/** The Android back button closes what is open, then goes back, then leaves the app. */
export function listenForBack(close: () => boolean) {
  if (!isNative) return
  void App.addListener('backButton', ({ canGoBack }) => {
    if (close()) return
    if (canGoBack) window.history.back()
    else void App.exitApp()
  })
}
