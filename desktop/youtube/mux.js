// Puts a video and its sound into one file, without changing either. Runs apart from the rest of
// Dogear, which would otherwise stand still meanwhile. `npm run build:desktop` packs the library
// into it.
import {
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  FilePathSource,
  FilePathTarget,
  Input,
  MP4,
  Mp4OutputFormat,
  Output,
  WEBM,
  WebMOutputFormat,
} from 'mediabunny'

/** @param {string[]} parts @param {string} target ending in .mp4, .m4a or .webm */
export async function mux(parts, target) {
  const inputs = parts.map(
    (path) => new Input({ source: new FilePathSource(path), formats: [MP4, WEBM] }),
  )
  const output = new Output({
    // The index goes at the end, so that a long video doesn't have to fit in memory.
    format: target.endsWith('.webm')
      ? new WebMOutputFormat()
      : new Mp4OutputFormat({ fastStart: false }),
    target: new FilePathTarget(target),
  })
  /** @type {{ kind: string, packets: AsyncGenerator<unknown>, add: (packet: any) => Promise<void>, close: () => void }[]} */
  const tracks = []
  for (const input of inputs) {
    const video = await input.getPrimaryVideoTrack()
    const audio = await input.getPrimaryAudioTrack()
    if (video?.codec && !tracks.some((t) => t.kind === 'video')) {
      const source = new EncodedVideoPacketSource(video.codec)
      output.addVideoTrack(source, { rotation: video.rotation })
      const config = await video.getDecoderConfig()
      tracks.push({
        kind: 'video',
        packets: new EncodedPacketSink(video).packets(),
        add: (/** @type {any} */ packet) =>
          source.add(packet, config ? { decoderConfig: config } : undefined),
        close: () => source.close(),
      })
    }
    if (audio?.codec && !tracks.some((t) => t.kind === 'audio')) {
      const source = new EncodedAudioPacketSource(audio.codec)
      output.addAudioTrack(source)
      const config = await audio.getDecoderConfig()
      tracks.push({
        kind: 'audio',
        packets: new EncodedPacketSink(audio).packets(),
        add: (/** @type {any} */ packet) =>
          source.add(packet, config ? { decoderConfig: config } : undefined),
        close: () => source.close(),
      })
    }
  }
  if (tracks.length === 0) throw new Error('Nothing to put together')
  await output.start()
  // The library makes one track wait for the other, so they go side by side.
  await Promise.all(
    tracks.map(async ({ packets, add, close }) => {
      for await (const packet of packets) await add(packet)
      close()
    }),
  )
  await output.finalize()
  for (const input of inputs) input.dispose()
}

if (process.parentPort) {
  process.parentPort.once('message', ({ data }) => {
    mux(data.parts, data.target).then(
      () => process.exit(0),
      (error) => {
        console.error(error)
        process.exit(error?.code === 'ENOSPC' ? 28 : 1)
      },
    )
  })
}
