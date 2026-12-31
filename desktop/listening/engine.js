// Finds speech in a recording and understands it, with sherpa-onnx and a model that were both
// downloaded. This needs a lot of memory and every bit of the processor, so it runs in a process
// of its own, which ends when the work is done.
import { createRequire } from 'node:module'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'

const RATE = 16000
/** What finding speech looks at in one go, in samples. */
const WINDOW = 512

/**
 * What the models have to be told. The names of their files are the same on Android.
 * @type {Record<string, (at: (name: string) => string, lang: string) => object>}
 */
const KINDS = {
  parakeet: (at) => ({
    transducer: {
      encoder: at('encoder.int8.onnx'),
      decoder: at('decoder.int8.onnx'),
      joiner: at('joiner.int8.onnx'),
    },
    tokens: at('tokens.txt'),
    modelType: 'nemo_transducer',
  }),
  whisper: (at, lang) => ({
    whisper: {
      encoder: at('encoder.int8.onnx'),
      decoder: at('decoder.int8.onnx'),
      language: lang,
      task: 'transcribe',
      // Whisper wants to hear silence at the end, but far less than the 10 seconds it gets.
      tailPaddings: 300,
    },
    tokens: at('tokens.txt'),
  }),
  qwen: (at) => ({
    qwen3Asr: {
      convFrontend: at('conv_frontend.onnx'),
      encoder: at('encoder.int8.onnx'),
      decoder: at('decoder.int8.onnx'),
      tokenizer: at('tokenizer'),
      maxNewTokens: 256,
    },
  }),
}

/** Half of the processor's threads are as good as all of them, and leave some for the rest. */
export const threads = () => Math.min(8, Math.max(2, Math.ceil(availableParallelism() / 2)))

/**
 * @param {{ library: string, vad: string, model: string, kind: string, lang: string, threads?: number }} what
 * @returns {import('../../src/listening/listen.ts').Engine}
 */
export function startEngine({ library, vad, model, kind, lang, threads: count = threads() }) {
  const addon = createRequire(import.meta.url)(library)
  const settings = KINDS[kind]
  if (!settings) throw new Error(`No such kind of model: ${kind}`)
  const recognizer = addon.createOfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      ...settings((name) => join(model, name), lang),
      numThreads: count,
      provider: 'cpu',
      debug: 0,
    },
  })
  if (!recognizer) throw new Error("The model couldn't be started")
  const detector = addon.createVoiceActivityDetector(
    {
      sileroVad: {
        model: vad,
        threshold: 0.4,
        minSilenceDuration: 0.25,
        minSpeechDuration: 0.1,
        maxSpeechDuration: 18,
        windowSize: WINDOW,
      },
      sampleRate: RATE,
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    },
    60,
  )
  if (!detector) throw new Error("Finding speech couldn't be started")

  /** @param {Int16Array} sound */
  const loud = (sound) => Float32Array.from(sound, (n) => n / 32768)
  return {
    async voice(sound) {
      // It only decides once for everything that it gets at a time.
      const all = sound && loud(sound)
      for (let i = 0; all && i < all.length; i += WINDOW) {
        addon.voiceActivityDetectorAcceptWaveform(detector, all.slice(i, i + WINDOW))
      }
      if (!sound) addon.voiceActivityDetectorFlush(detector)
      /** @type {[number, number][]} */
      const found = []
      while (!addon.voiceActivityDetectorIsEmpty(detector)) {
        // Electron doesn't allow memory that belongs to a library.
        const { start, samples } = addon.voiceActivityDetectorFront(detector, false)
        addon.voiceActivityDetectorPop(detector)
        found.push([start, start + samples.length])
      }
      return found
    },
    async hear(sound) {
      const stream = addon.createOfflineStream(recognizer)
      addon.acceptWaveformOffline(stream, { samples: loud(sound), sampleRate: RATE })
      const { text, tokens, timestamps } = JSON.parse(
        await addon.decodeOfflineStreamAsync(recognizer, stream),
      )
      return { text, tokens, times: timestamps }
    },
  }
}
