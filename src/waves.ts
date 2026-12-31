import { useEffect, useState } from 'react'
import { db, type Recording } from './db'
import { BARS, Loudness, stretches } from './lib/wave'

/** How often to show what was heard so far, in ms. */
const SHOW_EVERY = 250

/** Listens to a recording a little at a time, so that a long one fits in memory. */
async function measure(blob: Blob, onHeard: (bars: number[]) => void, signal: AbortSignal) {
  const { mixed, openTrack } = await import('./listening/sound')
  const { track, sink, close } = await openTrack(blob)
  try {
    const length = await track.computeDuration()
    const loudness = new Loudness(length)
    let shown = performance.now()
    for (const [from, to] of stretches(length) ?? [[0, Number.POSITIVE_INFINITY]]) {
      for await (const sample of sink.samples(from, to)) {
        const { sampleRate, timestamp } = sample
        try {
          signal.throwIfAborted()
          loudness.add(mixed(sample), sampleRate, timestamp)
        } finally {
          sample.close()
        }
        if (performance.now() - shown < SHOW_EVERY) continue
        shown = performance.now()
        onHeard(loudness.bars())
        // Lets the page draw, and react to a finger.
        await new Promise((resolve) => setTimeout(resolve))
      }
    }
    return loudness.bars()
  } finally {
    close()
  }
}

async function keep({ lessonId, name, blob }: Recording, bars: number[]) {
  await db.transaction('rw', db.waves, db.recordings, async () => {
    const there = new Set(await db.recordings.toCollection().primaryKeys())
    const waves = await db.waves.toCollection().primaryKeys()
    await db.waves.bulkDelete(waves.filter((id) => !there.has(id)))
    await db.waves.put({ lessonId, name, size: blob.size, bars })
  })
}

/** The shape of a lesson's recording. It grows while it's being heard. Null when it can't be. */
export function useWave(lessonId: string, wanted: boolean): number[] | null {
  const [wave, setWave] = useState<number[] | null>(() => new Array(BARS).fill(0))
  useEffect(() => {
    if (!wanted) return
    const stop = new AbortController()
    const { signal } = stop
    const show = (bars: number[]) => {
      if (!signal.aborted) setWave(bars.length > 0 ? bars : null)
    }
    const find = async () => {
      const recording = await db.recordings.get(lessonId)
      if (!recording) return
      const { name, blob } = recording
      const known = await db.waves.get(lessonId)
      if (known?.name === name && known.size === blob.size && known.bars.length % BARS === 0) {
        return show(known.bars)
      }
      const bars = await measure(blob, show, signal).catch(() => [])
      if (signal.aborted) return
      show(bars)
      await keep(recording, bars)
    }
    // The recording still plays without its shape.
    find().catch(() => show([]))
    return () => stop.abort()
  }, [lessonId, wanted])
  return wave
}
