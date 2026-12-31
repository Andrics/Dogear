// Playing a recording slower or faster without tearing it. Browsers keep the pitch by cutting the
// sound into pieces of 20 ms and laying them over each other, which roughens voices and music. Here
// the browser only plays it slower, which also lowers it, and Signalsmith Stretch raises it again.

type Stretch = AudioNode & {
  configure(options: { blockMs: number; splitComputation: boolean }): Promise<unknown>
  schedule(options: { active: boolean; semitones?: number }): Promise<unknown>
}

interface Stage {
  context: AudioContext
  stretch: Stretch
  /** The length of its pieces now, in ms. */
  block: number
}

interface Played {
  rate: number
  block: number
  /** Once there is one, the sound goes through it for as long as the element lives. */
  source?: MediaElementAudioSourceNode
}

/**
 * Longer pieces sound cleaner, but the sound comes that much later. Without a picture nobody
 * notices. With one, more than this starts to look out of step.
 */
const ALONE = 160
const WITH_PICTURE = 120
/** A moment for the last of the sound, before everything rests. */
const REST_AFTER = 1500

const playing = new Set<HTMLMediaElement>()
const elements = new WeakMap<HTMLMediaElement, Played>()
let stage: Stage | null = null
let opening: Promise<void> | null = null
let resting: ReturnType<typeof setTimeout> | undefined

/** Without it, the browser's own way of keeping the pitch goes on. */
const open = () => {
  opening ??= (async () => {
    const { default: create } = await import('signalsmith-stretch')
    const context = new AudioContext({ latencyHint: 'playback' })
    const stretch: Stretch = await create(context, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    })
    stretch.connect(context.destination)
    stage = { context, stretch, block: 0 }
  })().catch(() => {})
  return opening
}

function route(el: HTMLMediaElement, played: Played) {
  if (!stage || (played.rate === 1 && !played.source)) return
  // It would stay silent until the person touches something.
  if (stage.context.state !== 'running' && navigator.userActivation?.hasBeenActive === false) return
  const { context, stretch } = stage
  if (context.state !== 'running') void context.resume()
  played.source ??= context.createMediaElementSource(el)
  const { source, rate, block } = played
  source.disconnect()
  el.preservesPitch = false
  if (rate === 1) {
    source.connect(context.destination)
    void stretch.schedule({ active: false })
    return
  }
  if (stage.block !== block) {
    stage.block = block
    void stretch.configure({ blockMs: block, splitComputation: true })
  }
  void stretch.schedule({ active: true, semitones: -12 * Math.log2(rate) })
  source.connect(stretch)
}

/** Sets how fast a recording or a video plays, now and whenever it is started again. */
export function setSpeed(el: HTMLMediaElement, rate: number) {
  let played = elements.get(el)
  if (!played) {
    const mine: Played = { rate, block: ALONE }
    played = mine
    elements.set(el, mine)
    el.addEventListener('play', () => {
      playing.add(el)
      clearTimeout(resting)
      mine.block = (el as HTMLVideoElement).videoWidth > 0 ? WITH_PICTURE : ALONE
      route(el, mine)
    })
    el.addEventListener('pause', () => {
      playing.delete(el)
      clearTimeout(resting)
      resting = setTimeout(() => {
        if (playing.size === 0) void stage?.context.suspend()
      }, REST_AFTER)
    })
  }
  played.rate = rate
  el.playbackRate = rate
  if (!el.paused) route(el, played)
  if (rate === 1 || stage) return
  const mine = played
  void open().then(() => {
    if (!el.paused && !mine.source) route(el, mine)
  })
}

/** How much later than the element says its sound is heard, in seconds of real time. */
export function lagOf(el: HTMLMediaElement): number {
  const played = elements.get(el)
  return played?.source && played.rate !== 1 ? played.block / 1000 : 0
}
