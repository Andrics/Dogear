import type { Page } from '@playwright/test'

/**
 * Gives the starter lesson a made-up recording, where a file chooser can't be filled in. The page
 * has to be loaded again to see it. The answer is its SHA-256.
 */
export const addRecording = (page: Page) =>
  page.evaluate(async () => {
    // Long enough to be handed over in several parts, the last one shorter.
    const bytes = Uint8Array.from({ length: 2_000_001 }, (_, i) => (i * 31 + (i >> 8)) & 255)
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const asked = indexedDB.open('dogear')
      asked.onsuccess = () => resolve(asked.result)
      asked.onerror = () => reject(asked.error)
    })
    const change = db.transaction(['lessons', 'recordings'], 'readwrite')
    const lessons = change.objectStore('lessons').getAll()
    lessons.onsuccess = () => {
      const lesson = lessons.result.find(({ title }) => title === 'La página doblada')
      const blob = new Blob([bytes], { type: 'audio/mp4' })
      change.objectStore('recordings').put({ lessonId: lesson.id, name: 'sound.m4a', blob })
    }
    await new Promise((resolve, reject) => {
      change.oncomplete = resolve
      change.onerror = reject
    })
    db.close()
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  })
