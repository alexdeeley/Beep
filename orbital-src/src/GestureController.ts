import { clamp } from './config';
/** The whole screen is the dial: movement around the centre of the rings becomes rotation. */
export class GestureController {
  strength = 1.15; cx = 0; cy = 0; outer = 100;
  onTap: () => void = () => {};
  startRadius = 0;
  private pts = new Map<number, { x: number; y: number; moved: number; t: number }>();
  private pending = 0; private recent: { t: number; a: number }[] = []; private vel = 0; private fling: number | null = null;
  private key = 0;
  constructor(el: HTMLElement) {
    el.addEventListener('pointerdown', e => {
      try { el.setPointerCapture(e.pointerId); } catch { /* already released */ }
      this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: 0, t: performance.now() });
      if (this.pts.size === 1) {
        this.recent = []; this.pending = 0; this.vel = 0; this.fling = null;
        this.startRadius = Math.hypot(e.clientX - this.cx, e.clientY - this.cy) / this.outer;
      }
    });
    el.addEventListener('pointermove', e => {
      const p = this.pts.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      const rx = p.x - this.cx, ry = p.y - this.cy, r = Math.max(1, Math.hypot(rx, ry));
      const eff = clamp(r, this.outer * 0.45, this.outer * 0.85);
      const a = (rx * dy - ry * dx) / (r * eff) * this.strength / this.pts.size;
      p.x = e.clientX; p.y = e.clientY; p.moved += Math.hypot(dx, dy);
      this.pending += a; this.recent.push({ t: performance.now(), a });
      if (this.recent.length > 24) this.recent.shift();
    });
    const up = (e: PointerEvent) => {
      const p = this.pts.get(e.pointerId); if (!p) return;
      this.pts.delete(e.pointerId);
      const now = performance.now();
      if (p.moved < 9 && now - p.t < 350 && e.type === 'pointerup') this.onTap();
      if (this.pts.size === 0) {
        const last = this.recent.filter(q => now - q.t < 90);
        this.fling = last.length > 1 ? last.reduce((s, q) => s + q.a, 0) / 0.09 : 0;
      }
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    const keys: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, d: 1, a: -1 };
    addEventListener('keydown', e => { if (keys[e.key]) this.key = keys[e.key]; });
    addEventListener('keyup', e => { if (keys[e.key] === this.key) this.key = 0; });
  }
  get active() { return this.pts.size > 0 || this.key !== 0; }
  release() { this.pts.clear(); this.key = 0; this.pending = 0; this.fling = null; }
  /** Angular velocity wanted for this frame; null lets the rings coast on their own momentum. */
  read(dt: number): number | null {
    if (this.key) return this.key * 3.4;
    if (this.pts.size) {
      const raw = this.pending / Math.max(dt, 1 / 240); this.pending = 0;
      this.vel += (raw - this.vel) * (1 - Math.exp(-dt * 90));
      return this.vel;
    }
    if (this.fling !== null) { const f = this.fling; this.fling = null; return Math.abs(f) > 0.25 ? f : null; }
    return null;
  }
}
