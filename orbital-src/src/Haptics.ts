/**
 * Physical feedback through navigator.vibrate (Android and most other phones). iPhone Safari has no
 * vibrate, and iOS 26.5 closed the hidden-switch workaround, so there the clicks are sound only.
 */
export class Haptics {
  enabled = true;
  private last = 0; private busy = 0;
  private vib = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  get available() { return this.vib; }
  /** One detent. Kept short and spaced, so a fast spin reads as a run of clicks, not a buzz. */
  tick(strength = 1) {
    if (!this.enabled || !this.vib) return;
    const now = performance.now(); if (now - this.last < 34 || now < this.busy) return; this.last = now;
    navigator.vibrate(Math.round(5 + 5 * strength));
  }
  /** The snap of a breaking ring: a hard hit, then the pieces. Bigger in a chain of escapes. */
  snap(chain = 0) {
    if (!this.enabled || !this.vib) return;
    const k = Math.min(chain, 4), now = performance.now();
    this.busy = now + 260 + 40 * k; this.last = now;
    navigator.vibrate([38 + 8 * k, 26, 16, 22, 10 + 4 * k]);
  }
  stop() { if (this.vib) navigator.vibrate(0); }
}
