import { CFG, TAU, clamp, Settings } from './config';
import { Ring, RingManager } from './RingManager';
import { BallController } from './BallController';
import { ParticleSystem } from './ParticleSystem';
import { Heard } from './GenerativeMusicEngine';
const rgba = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a < 0.001 ? 0 : a.toFixed(3)})`;
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const WHITE = [255, 255, 255];
export interface ChartPoint { x: number; y: number; h: Heard; lit: number; }
export class Renderer {
  g: CanvasRenderingContext2D; w = 0; h = 0; cx = 0; cy = 0; R = 100; dpr = 1; maxDpr = 3;
  trail: { x: number; y: number; c: number[]; brk?: boolean }[] = []; chords: { x: number; y: number; life: number; c: number[] }[] = [];
  chart: ChartPoint[] = []; chartPath: number[] = []; chartAlpha = 0; private soft: HTMLCanvasElement;
  constructor(public cv: HTMLCanvasElement) {
    this.g = cv.getContext('2d', { alpha: false })!;
    this.soft = document.createElement('canvas'); this.soft.width = this.soft.height = 128;
    const s = this.soft.getContext('2d')!, r = s.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,.85)'); r.addColorStop(0.18, 'rgba(225,238,255,.42)'); r.addColorStop(0.45, 'rgba(170,200,255,.12)'); r.addColorStop(1, 'rgba(120,160,255,0)');
    s.fillStyle = r; s.fillRect(0, 0, 128, 128);
  }
  private goal = { cx: 0, cy: 0, R: 100 };
  /** Fit the rings into the free rectangle the interface leaves. The view glides there unless told to snap. */
  resize(left: number, top: number, right: number, bottom: number, snap: boolean) {
    this.w = innerWidth; this.h = innerHeight; this.dpr = Math.min(devicePixelRatio || 1, this.maxDpr);
    const W = Math.round(this.w * this.dpr), H = Math.round(this.h * this.dpr);
    if (this.cv.width !== W || this.cv.height !== H) { this.cv.width = W; this.cv.height = H; }
    this.goal = { cx: (left + right) / 2, cy: (top + bottom) / 2, R: Math.max(40, Math.min(right - left, bottom - top) / 2 - 16) };
    if (snap) this.glide(99);
  }
  glide(dt: number) {
    const k = 1 - Math.exp(-dt * 5), g = this.goal;
    this.cx += (g.cx - this.cx) * k; this.cy += (g.cy - this.cy) * k; this.R += (g.R - this.R) * k;
  }
  // the force of a breaking ring: the whole view is knocked toward the break, then springs back
  private kx = 0; private ky = 0; private kvx = 0; private kvy = 0; private pop = 0; private popV = 0;
  kick(angle: number, amt: number) {
    this.kvx += Math.cos(angle) * amt * this.R * 0.9; this.kvy += Math.sin(angle) * amt * this.R * 0.9; this.popV += amt * 0.75;
  }
  private spring(dt: number) {
    const w = 26, z = 0.3, n = Math.ceil(dt / 0.004), h = dt / n;
    for (let i = 0; i < n; i++) {
      this.kvx += (-w * w * this.kx - 2 * z * w * this.kvx) * h; this.kx += this.kvx * h;
      this.kvy += (-w * w * this.ky - 2 * z * w * this.kvy) * h; this.ky += this.kvy * h;
      this.popV += (-w * w * this.pop - 2 * z * w * this.popV) * h; this.pop += this.popV * h;
    }
  }
  scale(f: number) { for (const p of this.trail) { p.x *= f; p.y *= f; } for (const p of this.chords) { p.x *= f; p.y *= f; } }
  private trailAge = 0;
  addTrail(b: BallController, c: number[], len: number, dt: number) {
    this.trailAge += dt; if (this.trailAge < 1 / 75) return; this.trailAge = 0;      // same length at any frame rate
    this.trail.push({ x: b.x, y: b.y, c }); while (this.trail.length > len) this.trail.shift();
  }
  clear() { this.trail = []; this.chords = []; this.kx = this.ky = this.kvx = this.kvy = this.pop = this.popV = 0; }
  private arc(g: Ring, r: number) {
    const c = this.g, n = 132, a0 = g.angle + g.half, span = TAU - 2 * g.half, amp = g.hitAge < 0.7 ? 0.02 * g.hitAmp * Math.exp(-g.hitAge * 6) * Math.cos(g.hitAge * 38) : 0;
    const grow = clamp(g.age / 1.1, 0, 1), e = g.serial < 3 && g.age < 1.1 || g.age < 1.1 ? 1 - Math.pow(1 - grow, 3) : 1;   // a new ring draws itself from the far side to its opening
    c.beginPath();
    if (Math.abs(amp) < 0.0004) { const m = a0 + span / 2; c.arc(0, 0, r * this.R, m - span / 2 * e, m + span / 2 * e); return; }
    for (let i = 0; i <= n; i++) {
      const a = a0 + span * (0.5 + (i / n - 0.5) * e); let d = Math.abs(a - g.hitAngle) % TAU; if (d > Math.PI) d = TAU - d;
      const q = (r + amp * Math.exp(-d * d * 5)) * this.R; c.lineTo(Math.cos(a) * q, Math.sin(a) * q);
    }
  }
  private ring(g: Ring, i: number, r: number, set: Settings, alpha: number) {
    const c = this.g, inner = i === 0, A = alpha * clamp(g.age * 2.5, 0, 1), px = Math.max(1, this.R / 190);
    if (r > 1.6) return;
    this.arc(g, r);
    c.lineCap = 'round';
    if (set.glow > 0.02) {
      c.globalCompositeOperation = 'lighter';
      c.strokeStyle = rgba(g.color, A * set.glow * (0.1 + 0.16 * g.flash)); c.lineWidth = px * (inner ? 17 : 13); c.stroke();
      c.strokeStyle = rgba(g.color, A * set.glow * (0.22 + 0.25 * g.flash)); c.lineWidth = px * (inner ? 8 : 6.5); c.stroke();
      c.globalCompositeOperation = 'source-over';
    }
    c.strokeStyle = rgba(mix(g.color, WHITE, inner ? 0.5 + 0.5 * g.flash : 0.12), A); c.lineWidth = px * (inner ? 3.6 : 2.4); c.stroke();
    // engraved graduations: each ring has its own pattern, so rings differ by form as well as colour
    const R = r * this.R, span = TAU - 2 * g.half, a0 = g.angle + g.half;
    if (g.style < 3) {
      const n = [72, 24, 48][g.style], l0 = px * 6, l1 = px * [10, 15, 8][g.style];
      c.beginPath();
      for (let k = 1; k < n; k++) {
        const a = a0 + span * k / n, x = Math.cos(a), y = Math.sin(a), L = g.style === 0 && k % 6 === 0 ? l1 * 1.45 : l1;
        c.moveTo(x * (R + l0), y * (R + l0)); c.lineTo(x * (R + L), y * (R + L));
      }
      c.lineCap = g.style === 2 ? 'round' : 'butt'; c.lineWidth = px * [1, 1.6, 2.6][g.style]; c.strokeStyle = rgba(g.color, A * 0.75); c.stroke();
    } else { c.beginPath(); c.arc(0, 0, R + px * 8, a0 + 0.03, a0 + span - 0.03); c.lineWidth = px * 1.1; c.strokeStyle = rgba(g.color, A * 0.7); c.stroke(); }
    // the two ends of the opening: bright posts, largest on the ring in play
    for (const s of [-1, 1]) {
      const a = g.angle + s * g.half, x = Math.cos(a), y = Math.sin(a), b = px * (inner ? 11 : 7);
      c.lineCap = 'round'; c.strokeStyle = rgba(WHITE, A); c.lineWidth = px * (inner ? 5 : 3.2);
      c.beginPath(); c.moveTo(x * (R - b * 0.35), y * (R - b * 0.35)); c.lineTo(x * (R + b), y * (R + b)); c.stroke();
    }
  }
  draw(dt: number, rings: RingManager, ball: BallController, parts: ParticleSystem, set: Settings, o: { alpha: number; ball: number; light: number; guide: { angle: number; t: number } | null; time: number }) {
    const c = this.g, R = this.R, px = Math.max(1, R / 190);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
    c.fillStyle = '#000'; c.fillRect(0, 0, this.w, this.h);
    this.spring(dt); const k = this.dpr * (1 + this.pop);
    c.setTransform(k, 0, 0, k, (this.cx + this.kx) * this.dpr, (this.cy + this.ky) * this.dpr);
    if (o.alpha > 0.01) {
      // straight lines between recent strikes: the figure the ball is drawing in this ring
      c.lineCap = 'butt'; c.lineWidth = px;
      for (let i = 1; i < this.chords.length; i++) {
        const a = this.chords[i - 1], b = this.chords[i]; b.life -= dt * 0.07;
        c.strokeStyle = rgba(b.c, 0.34 * set.trail * o.alpha * clamp(b.life, 0, 1)); c.beginPath(); c.moveTo(a.x * R, a.y * R); c.lineTo(b.x * R, b.y * R); c.stroke();
      }
      this.chords = this.chords.filter((p, i) => p.life > 0 || i === this.chords.length - 1).slice(-22);
      // trail: one tapering ribbon
      const T = this.trail, n = T.length;
      if (n > 2 && set.trail > 0.02) {
        c.lineCap = 'round';      // opaque strokes, oldest first, so overlaps never show as bands
        const seg = 1;
        for (let i = 0; i < n - 1; i += seg) {
          const q = (i + seg) / n, col = mix([0, 0, 0], mix(T[i].c, WHITE, q * q * 0.5), q * q * 0.8 * set.trail * o.alpha * o.ball);
          c.beginPath(); c.moveTo(T[i].x * R, T[i].y * R); c.lineTo(T[i + 1].x * R, T[i + 1].y * R);
          c.strokeStyle = rgba(col, 1); c.lineWidth = CFG.ballR * R * 1.5 * (0.12 + 0.88 * q * q); c.stroke();
        }
      }
      for (const w of parts.waves) { c.strokeStyle = rgba(w.c, w.life * w.life * 0.5); c.lineWidth = px * 2 * w.life; c.beginPath(); c.arc(0, 0, w.r * R, 0, TAU); c.stroke(); }
      for (const s of parts.shards) {
        const q = s.life / s.max, x = Math.cos(s.a) * s.r * R, y = Math.sin(s.a) * s.r * R, t = s.a + Math.PI / 2 + s.spin * (1 - q), L = s.span * s.r * R / 2 * q;
        c.strokeStyle = rgba(mix(s.c, WHITE, q * 0.6), q * o.alpha); c.lineWidth = px * 3 * q; c.beginPath();
        c.moveTo(x - Math.cos(t) * L, y - Math.sin(t) * L); c.lineTo(x + Math.cos(t) * L, y + Math.sin(t) * L); c.stroke();
      }
      for (let i = 2; i >= 0; i--) this.ring(rings.rings[i], i, rings.radius(i), set, o.alpha);
      if (o.guide) {        // where the next strike will land
        const a = o.guide.angle, r0 = (rings.radius(0)) * R, f = clamp(1.4 - o.guide.t * 0.5, 0.45, 1) * o.alpha;
        c.save(); c.rotate(a); c.translate(r0 - px * 8, 0); c.fillStyle = rgba(WHITE, f); c.beginPath(); c.moveTo(0, 0); c.lineTo(-px * 9, px * 5); c.lineTo(-px * 9, -px * 5); c.fill(); c.restore();
      }
      c.globalCompositeOperation = 'lighter';
      for (const p of parts.sparks) {
        const q = p.life / p.max, z = px * p.size * (0.6 + q) ; c.fillStyle = rgba(mix(p.c, WHITE, q * 0.5), q); c.beginPath(); c.arc(p.x * R, p.y * R, z, 0, TAU); c.fill();
      }
      const bx = ball.x * R, by = ball.y * R, br = CFG.ballR * R, pulse = o.light < 0.35 ? 0.75 + 0.25 * Math.sin(o.time * 9) : 1;
      if (set.glow > 0.02) { c.globalAlpha = clamp(set.glow, 0, 1) * o.alpha * o.ball * (0.35 + 0.65 * o.light) * pulse; const s = br * (4.5 + 4 * o.light); c.drawImage(this.soft, bx - s, by - s, s * 2, s * 2); c.globalAlpha = 1; }
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = rgba(WHITE, o.alpha * (0.15 + 0.85 * o.ball)); c.beginPath(); c.arc(bx, by, br, 0, TAU); c.fill();
      c.strokeStyle = rgba([0, 0, 0], o.alpha * o.ball); c.lineWidth = px * 1.2; c.beginPath(); c.arc(bx, by, br + px * 1.1, 0, TAU); c.stroke();
    }
    if (this.chartAlpha > 0.01) this.drawChart(dt, px);
  }
  // ---- the star chart shown when a run ends: centre = start of the run, rim = its last moment
  buildChart(heard: Heard[]) {
    const end = heard.length ? Math.max(8, heard[heard.length - 1].t) : 1;
    this.chart = heard.map(h => { const r = 0.1 + 0.86 * Math.sqrt(h.t / end); return { x: Math.cos(h.angle) * r, y: Math.sin(h.angle) * r, h, lit: 0 }; });
    this.chartPath = [];
  }
  private drawChart(dt: number, px: number) {
    const c = this.g, R = this.R, A = this.chartAlpha;
    c.lineCap = 'round'; c.globalCompositeOperation = 'source-over';
    c.strokeStyle = rgba([130, 170, 255], A * 0.55); c.lineWidth = px * 1.2; c.beginPath(); c.arc(0, 0, R, 0, TAU); c.stroke();
    c.beginPath(); for (let i = 0; i < 72; i++) { const a = i / 72 * TAU, l = i % 6 ? 5 : 11; c.moveTo(Math.cos(a) * R, Math.sin(a) * R); c.lineTo(Math.cos(a) * (R - l * px), Math.sin(a) * (R - l * px)); } c.stroke();
    const P = this.chartPath;
    for (let i = 1; i < P.length; i++) {
      const a = this.chart[P[i - 1]], b = this.chart[P[i]]; if (!a || !b) continue; const age = P.length - i;
      c.strokeStyle = rgba([190, 215, 255], A * (0.25 + 0.6 * Math.exp(-age / 7))); c.lineWidth = px * 1.5; c.beginPath(); c.moveTo(a.x * R, a.y * R); c.lineTo(b.x * R, b.y * R); c.stroke();
    }
    for (const p of this.chart) {
      p.lit *= Math.exp(-dt * 1.3); const esc = p.h.kind === 'escape', x = p.x * R, y = p.y * R;
      const col = esc ? [255, 214, 120] : [[110, 190, 255], [185, 160, 255], [255, 130, 215], [240, 245, 255]][p.h.serial % 4];
      const z = px * ((esc ? 4.5 : 2.1) + p.lit * 5);
      if (p.lit > 0.03) { c.globalCompositeOperation = 'lighter'; c.globalAlpha = p.lit * A; const s = px * 34; c.drawImage(this.soft, x - s, y - s, s * 2, s * 2); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; }
      c.fillStyle = rgba(mix(col, WHITE, p.lit), A);
      c.beginPath();
      if (esc) { c.moveTo(x, y - z * 1.5); c.lineTo(x + z, y); c.lineTo(x, y + z * 1.5); c.lineTo(x - z, y); } else c.arc(x, y, z, 0, TAU);
      c.fill();
    }
  }
}
