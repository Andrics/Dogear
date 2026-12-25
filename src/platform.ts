import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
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
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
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
