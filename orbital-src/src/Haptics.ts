/**
 * Physical feedback. Android and most other phones take navigator.vibrate. iPhone Safari has no vibrate,
 * but since iOS 18 flicking a native switch gives one light system tap, so a hidden switch stands in there.
 */
export class Haptics {
  enabled = true;
  private sw: HTMLLabelElement | null = null; private last = 0; private busy = 0;
  private vib = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  constructor() {
    if (this.vib || typeof document === 'undefined') return;
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!ios) return;
    const l = document.createElement('label'), i = document.createElement('input');
    i.type = 'checkbox'; i.setAttribute('switch', ''); i.tabIndex = -1;
    l.setAttribute('aria-hidden', 'true'); l.style.cssText = 'position:fixed;left:-99px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden';
    l.appendChild(i); l.addEventListener('click', e => e.stopPropagation()); document.body.appendChild(l); this.sw = l;
  }
  get available() { return this.vib || !!this.sw; }
  private tap() { this.sw?.click(); }
  /** One detent. Kept short and spaced, so a fast spin reads as a run of clicks, not a buzz. */
  tick(strength = 1) {
    if (!this.enabled) return;
    const now = performance.now(); if (now - this.last < (this.vib ? 34 : 55) || now < this.busy) return; this.last = now;
    if (this.vib) navigator.vibrate(Math.round(5 + 5 * strength)); else this.tap();
  }
  /** The snap of a breaking ring: a hard hit, then the pieces. Bigger in a chain of escapes. */
  snap(chain = 0) {
    if (!this.enabled) return;
    const k = Math.min(chain, 4), now = performance.now();
    this.busy = now + 260 + 40 * k; this.last = now;
    if (this.vib) navigator.vibrate([38 + 8 * k, 26, 16, 22, 10 + 4 * k]);
    else { this.tap(); setTimeout(() => this.tap(), 90); if (k) setTimeout(() => this.tap(), 170); }
  }
  stop() { if (this.vib) navigator.vibrate(0); }
}
