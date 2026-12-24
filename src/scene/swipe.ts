/** Pixels to the next storey, and the size of a first movement that must be a wheel notch. */
const FAR = 260, NOTCH = 60;
/** Milliseconds without movement that end a swipe, and that it may still speed up after a step. */
export const REST = 160;
const COAST = 420;

/**
 * Turns wheel movement into steps with a position in between. One swipe is at most one step,
 * however long the trackpad coasts afterwards. A notch of a mouse wheel is a step by itself.
 */
export class Swipe {
  private total = 0; private last = -Infinity; private stepped = -Infinity; private way = 0; private low = 0;

  /** How far the current swipe is towards a step, from -1 to 1. */
  get part(): number { return this.total / FAR; }

  /** Takes a movement in pixels at a time in milliseconds. Returns the direction of a step, or 0. */
  feed(delta: number, now: number): -1 | 0 | 1 {
    const size = Math.abs(delta), quiet = now - this.last >= REST; this.last = now;
    if (this.way) {
      // Coasting only slows down. A pause, a turn or a fresh push starts another swipe.
      const settled = now - this.stepped > COAST; if (!settled) this.low = size;
      if (!quiet && delta * this.way >= 0 && !(settled && size > this.low * 1.8 + 6)) { this.low = Math.min(this.low, size); return 0; }
      this.way = 0;
    }
    if (quiet) this.total = 0;
    if (quiet && size >= NOTCH) return this.step(delta, now);
    this.total += delta; return Math.abs(this.total) < FAR ? 0 : this.step(delta, now);
  }
  /** Ends a swipe that came to rest on the way. Returns the step to the nearest storey, or 0 to go back. */
  settle(now: number): -1 | 0 | 1 { if (Math.abs(this.part) >= 0.5) return this.step(this.total, now); this.total = 0; return 0; }

  private step(delta: number, now: number): -1 | 1 { this.way = Math.sign(delta); this.total = 0; this.stepped = now; this.low = Math.abs(delta); return this.way as -1 | 1; }
}
