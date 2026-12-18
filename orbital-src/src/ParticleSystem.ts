import { Ring } from './RingManager';
import { TAU } from './config';
interface P { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; c: number[]; }
interface Shard { a: number; span: number; r: number; vr: number; va: number; spin: number; life: number; max: number; c: number[]; }
/** Sparks and ring fragments, in the same units as the rings. Fixed pools, so nothing is allocated mid-game. */
export class ParticleSystem {
  sparks: P[] = []; shards: Shard[] = []; waves: { r: number; life: number; c: number[] }[] = []; reduced = false;
  private push(p: P) { if (this.sparks.length > 260) this.sparks.shift(); this.sparks.push(p); }
  strike(x: number, y: number, nx: number, ny: number, force: number, c: number[]) {
    if (this.reduced) return;
    const n = 4 + Math.round(force * 7), base = Math.atan2(ny, nx);
    for (let i = 0; i < n; i++) {
      const a = base + (Math.random() - 0.5) * 2.4, s = (0.15 + Math.random() * 0.7) * (0.5 + force), m = 0.3 + Math.random() * 0.45;
      this.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: m, max: m, size: 0.5 + Math.random(), c });
    }
  }
  escape(ring: Ring, R: number, angle: number) {
    const n = this.reduced ? 0 : 34, solid = TAU - ring.half * 2;
    for (let i = 0; i < n; i++) {
      // the ring breaks from the opening round to the far side
      const a = ring.angle + ring.half + solid * (i + 0.5) / n, far = Math.min(i, n - 1 - i) / (n / 2), m = 0.75 + far * 0.55 + Math.random() * 0.3;
      this.shards.push({ a, span: solid / n * 0.82, r: R, vr: 0.1 + Math.random() * 0.34 + 0.25 * (1 - far), va: ring.omega * 0.3 + (Math.random() - 0.5) * 0.7, spin: (Math.random() - 0.5) * 3, life: m, max: m, c: ring.color });
    }
    if (this.reduced) return;
    const x = Math.cos(angle) * R, y = Math.sin(angle) * R;
    for (let i = 0; i < 64; i++) {
      const a = angle + (Math.random() - 0.5) * (i < 40 ? 1.5 : TAU), s = 0.2 + Math.random() * 1.5, m = 0.6 + Math.random() * 1.1;
      this.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: m, max: m, size: 0.6 + Math.random() * 1.5, c: i % 4 === 0 ? [255, 214, 130] : ring.color });
    }
    this.waves.push({ r: R, life: 1, c: ring.color });
  }
  scale(f: number) { for (const p of this.sparks) { p.x *= f; p.y *= f; } for (const s of this.shards) s.r *= f; for (const w of this.waves) w.r *= f; }
  step(dt: number) {
    const k = Math.exp(-dt * 1.9);
    for (const p of this.sparks) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= k; p.vy *= k; p.life -= dt; }
    for (const s of this.shards) { s.r += s.vr * dt; s.a += s.va * dt; s.life -= dt; }
    for (const w of this.waves) { w.r += dt * 1.5; w.life -= dt * 1.5; }
    this.sparks = this.sparks.filter(p => p.life > 0); this.shards = this.shards.filter(s => s.life > 0); this.waves = this.waves.filter(w => w.life > 0);
  }
  clear() { this.sparks = []; this.shards = []; this.waves = []; }
}
