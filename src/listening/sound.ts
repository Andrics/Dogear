// The sound of a recording or a video, a little at a time, so that a long film fits in memory.
import type { AudioSample } from 'mediabunny'
import type { VideoSource } from '../videos'
import { RATE } from './listen.ts'
import { Resampler } from './resample.ts'

export class UnreadableError extends Error {
  constructor() {
    super(
      "Dogear can't read the sound of this file. MP3, M4A and MP4 files work almost everywhere.",
    )
  }
}

/** All channels as one. */
export function mixed(sample: AudioSample): Float32Array {
  const out = new Float32Array(sample.numberOfFrames)
  const channel = new Float32Array(sample.numberOfFrames)
  for (let i = 0; i < sample.numberOfChannels; i++) {
    sample.copyTo(channel, { planeIndex: i, format: 'f32-planar' })
    for (let n = 0; n < out.length; n++) {
      out[n] = (out[n] as number) + (channel[n] as number) / sample.numberOfChannels
    }
  }
  return out
}

export interface OpenedSound {
  /** In seconds. */
  length: number
  parts: AsyncGenerator<Int16Array>
}

/** A smaller hole than this comes from rounding. In seconds. */
const HOLE = 0.05

/** The sound in a file, and how to let go of the file again. */
export async function openTrack(source: Blob | VideoSource) {
  const { ALL_FORMATS, AudioSampleSink, BlobSource, CustomSource, Input } = await import(
    'mediabunny'
  )
  const input = new Input({
    formats: ALL_FORMATS,
    source:
      source instanceof Blob
        ? new BlobSource(source)
        : new CustomSource({
            getSize: () => source.size,
            read: async (start, end) =>
              new Uint8Array(await (await source.read(start, end)).arrayBuffer()),
          }),
  })
  const track = await input.getPrimaryAudioTrack().catch(() => null)
  if (!track || !(await track.canDecode().catch(() => false))) {
    input.dispose()
    throw new UnreadableError()
  }
  return { track, sink: new AudioSampleSink(track), close: () => input.dispose() }
}

export async function openSound(source: Blob | VideoSource): Promise<OpenedSound> {
  const { track, sink, close } = await openTrack(source)
  const length = await track.computeDuration()

  async function* parts() {
    let resampler: Resampler | undefined
    let rate = 0
    /** How much of the recording was handed over, counted in its own samples. */
    let done = 0
    let waiting: Int16Array[] = []
    let size = 0
    const together = () => {
      const whole = new Int16Array(size)
      let at = 0
      for (const part of waiting) {
        whole.set(part, at)
        at += part.length
      }
      waiting = []
      size = 0
      return whole
    }
    try {
      for await (const sample of sink.samples()) {
        if (!resampler) {
          rate = sample.sampleRate
          resampler = new Resampler(rate)
        }
        let sound = mixed(sample)
        const { timestamp } = sample
        sample.close()
        // The sound of a video can start later than its picture, or stop for a while.
        const ahead = Math.round(timestamp * rate) - done
        if (ahead > HOLE * rate) {
          const filled = new Float32Array(ahead + sound.length)
          filled.set(sound, ahead)
          sound = filled
        } else if (timestamp < 0) sound = sound.slice(Math.min(sound.length, -ahead))
        done += sound.length
        const part = resampler.push(sound)
        waiting.push(part)
        size += part.length
        if (size >= RATE) yield together()
      }
      if (resampler) waiting.push(resampler.push(null))
      size = waiting.reduce((n, part) => n + part.length, 0)
      if (size > 0) yield together()
    } finally {
      close()
    }
  }
  return { length, parts: parts() }
}
