/** Without a touch, a key or a scroll for this long, nobody is assumed to be reading. */
export const IDLE_AFTER = 2 * 60_000
/** Background pages wake about once a minute. A longer gap means the device was asleep. */
export const LONGEST_GAP = 90_000

/**
 * Adds up time spent studying. It has no timer of its own: whoever uses it says when
 * something happened, and the time since the last call is judged by how things were until then.
 */
export class Stopwatch {
  private at: number
  private touchedAt: number
  private visible: boolean
  private spent = 0

  /** Sound and video go on without touching anything, and also out of sight. */
  constructor(
    now: number,
    visible: boolean,
    private readonly playing: boolean,
  ) {
    this.at = now
    this.touchedAt = now
    this.visible = visible
  }

  step(now: number) {
    const until = this.playing ? now : Math.min(now, this.touchedAt + IDLE_AFTER)
    if (this.playing || this.visible) {
      this.spent += Math.min(Math.max(0, until - this.at), LONGEST_GAP)
    }
    this.at = now
  }

  touch(now: number) {
    this.step(now)
    this.touchedAt = now
  }

  show(now: number, visible: boolean) {
    this.step(now)
    this.visible = visible
    this.touchedAt = now
  }

  /** Hands over whole seconds. The rest stays for next time. */
  take(): number {
    const seconds = Math.round(this.spent / 1000)
    this.spent -= seconds * 1000
    return seconds
  }
}
