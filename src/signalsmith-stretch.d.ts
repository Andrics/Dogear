declare module 'signalsmith-stretch' {
  /** The node also has everything in its readme. */
  export default function create(
    context: BaseAudioContext,
    options?: AudioWorkletNodeOptions,
    // biome-ignore lint/suspicious/noExplicitAny: it adds its methods at run time
  ): Promise<any>
}
