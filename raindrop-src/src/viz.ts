import { Engine, MAX_SECS } from './engine';
import { POUR, dropletLen, tap } from './dsp';

const TAU = Math.PI * 2, BUCKETS = 32;
// cyan > blue > purple > magenta > orange, left to right
const STOPS = [[0, 238, 255], [70, 140, 255], [160, 80, 255], [255, 50, 200], [255, 130, 30]];
function hue(t: number): number[] {
  const x = Math.min(0.9999, Math.max(0, t)) * (STOPS.length - 1), i = x | 0, f = x - i;
  return STOPS[i].map((v, k) => Math.round(v + (STOPS[i + 1][k] - v) * f));
}
const COL = Array.from({ length: BUCKETS }, (_, i) => hue(i / (BUCKETS - 1)));
// quiet samples still move the liquid visibly; printed values stay exact
const lift = (v: number) => 0.5 + 0.5 * Math.sign(v) * Math.pow(Math.min(1, Math.abs(v)), 0.7);
const unlift = (l: number) => { const q = l * 2 - 1; return Math.sign(q) * Math.pow(Math.abs(q), 1 / 0.7); };
const rgba = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

interface Drop { target: number; hz: number; b: number; s: number; x0: number; main: boolean; }
interface Cell { x: number; y: number; w: number; h: number; top: number; c: number; row: number; }

export class Viz {
  private g: CanvasRenderingContext2D; private W = 0; private H = 0; private dpr = 1; private scale = 1;
  private cells: Cell[] = []; private N = 0; private lv = new Float32Array(512); private tg = new Float32Array(512);
  private glow = new Float32Array(512); private rip = new Float32Array(512); private seen = new Uint8Array(512);
  private drops: Drop[] = []; private parts: number[][] = [];
  private ghost = new Float32Array(257); private ghostT = new Float32Array(257);
  private halos: HTMLCanvasElement[] = []; private sprites: HTMLCanvasElement[] = [];
  private raf = 0; private last = 0; private lastPos = 0; private nextSpawn = 0; private order = 0; private sampleAt = 0; private slow = 0; private t = 0;
  private reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private recT = 0; private ro: ResizeObserver;
  onFrame: ((pos: number) => void) | null = null;

  constructor(private cv: HTMLCanvasElement, private e: Engine) {
    this.g = cv.getContext('2d', { alpha: false })!;
    this.halos = COL.map((c) => {
      const h = document.createElement('canvas'); h.width = h.height = 64; const x = h.getContext('2d')!;
      const r = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      r.addColorStop(0, rgba(c, 0.9)); r.addColorStop(0.35, rgba(c, 0.28)); r.addColorStop(1, rgba(c, 0));
      x.fillStyle = r; x.fillRect(0, 0, 64, 64); return h;
    });
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(cv); this.resize();
    const loop = (now: number) => { this.raf = requestAnimationFrame(loop); this.frame(now); };
    this.raf = requestAnimationFrame(loop);
  }
  destroy() { cancelAnimationFrame(this.raf); this.ro.disconnect(); }
  private resize() {
    const r = this.cv.getBoundingClientRect(); if (!r.width || !r.height) return;
    this.W = r.width; this.H = r.height; this.dpr = Math.min(3, devicePixelRatio || 1) * this.scale;
    this.cv.width = Math.round(this.W * this.dpr); this.cv.height = Math.round(this.H * this.dpr); this.N = 0;
  }

  private layout(N: number) {
    const { W, H } = this, asp = N <= 2 ? 1.5 : N <= 12 ? 2.1 : N <= 64 ? 2.5 : 2.7, fall = N <= 12 ? 0.68 : N <= 64 ? 0.72 : 0.8;
    let best = -1, C = 1;
    for (let c = 1; c <= N; c++) {
      const rows = Math.ceil(N / c), w = Math.min((W / c) * 0.86, ((H / rows) * fall) / asp);
      const s = w * (N % c === 0 ? 1.28 : 1); if (s > best) { best = s; C = c; }
    }
    const rows = Math.ceil(N / C), ch = H / rows, w = Math.min((W / C) * 0.86, (ch * fall) / asp), h = w * asp;
    const cw = Math.min(W / C, w * 1.7), label = N <= 12 ? 22 : 0;
    this.cells = [];
    for (let i = 0; i < N; i++) {
      const row = (i / C) | 0, col = i % C, inRow = row === rows - 1 ? N - row * C : C;
      const x = (W - inRow * cw) / 2 + (col + 0.5) * cw;
      this.cells.push({ x: x - w / 2, y: (row + 1) * ch - h - Math.min(6, ch * 0.05) - label, w, h, top: row * ch, c: N === 1 ? 8 : Math.round((i / (N - 1)) * (BUCKETS - 1)), row });
    }
    this.lv.fill(0); this.glow.fill(0); this.rip.fill(0); this.seen.fill(0); this.drops = []; this.parts = []; this.nextSpawn = 0; this.N = N;
    this.sprites = [];
    if (N > 64) {
      this.sprites = COL.map((c, i) => {
        const s = document.createElement('canvas'), p = 2; s.width = Math.ceil((w + p * 2) * this.dpr); s.height = Math.ceil((h + p * 2) * this.dpr);
        const x = s.getContext('2d')!; x.scale(this.dpr, this.dpr); x.translate(p, p);
        this.shape(x, 0, 0, w, h, i % 3); x.fillStyle = rgba(c, 0.13); x.fill();
        x.lineWidth = Math.max(0.6, w * 0.07); x.strokeStyle = rgba(c, 0.85); x.stroke(); return s;
      });
    }
  }
  /** Four glass silhouettes, all sharing one body floor so levels line up. */
  private shape(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, v: number) {
    const nk = [0.17, 0.13, 0.21, 0.15][v] * w, m = x + w / 2, lip = h * 0.035, nh = h * [0.17, 0.2, 0.15, 0.2][v], sh = h * [0.34, 0.3, 0.27, 0.38][v], r = w * [0.16, 0.24, 0.1, 0.3][v];
    g.beginPath();
    g.moveTo(m - nk * 1.25, y); g.lineTo(m + nk * 1.25, y); g.lineTo(m + nk * 1.25, y + lip); g.lineTo(m + nk, y + lip * 1.4); g.lineTo(m + nk, y + nh);
    g.bezierCurveTo(m + nk, y + nh + (sh - nh) * 0.6, x + w, y + nh + (sh - nh) * 0.35, x + w, y + sh);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r); g.lineTo(x, y + sh);
    g.bezierCurveTo(x, y + nh + (sh - nh) * 0.35, m - nk, y + nh + (sh - nh) * 0.6, m - nk, y + nh);
    g.lineTo(m - nk, y + lip * 1.4); g.lineTo(m - nk * 1.25, y + lip); g.closePath();
  }
  private surf(c: Cell, l: number) { return c.y + c.h * (0.95 - 0.6 * l); }

  private frame(now: number) {
    const dt = Math.min(0.05, (now - this.last) / 1000 || 0.016); this.last = now; this.t += dt;
    if (!this.W) return;
    // hold frame rate: lower the canvas resolution one step if frames stay slow
    this.slow = this.slow * 0.97 + (dt > 0.026 ? 0.03 : 0);
    if (this.slow > 0.6 && this.scale > 0.55 && document.visibilityState === 'visible') { this.scale *= 0.8; this.slow = 0; this.resize(); }
    const e = this.e, p = e.params, N = p.bottles, s = e.sound;
    if (N !== this.N) this.layout(N);
    let pos = 0, len = 1, sr = 48000, active = false, long = p.mode === 1, speed = e.rate();
    if (e.recording) {
      sr = e.ctx!.sampleRate; len = MAX_SECS * sr; active = true; long = true; speed = 1;
      const real = e.recSamples; this.recT = Math.abs(real - this.recT) > sr * 0.3 ? real : this.recT + dt * sr + (real - this.recT) * 0.1; pos = this.recT;
    } else if (s) { pos = e.position(); len = s.len; sr = s.sr; active = e.playing; }
    this.onFrame?.(s && !e.recording ? (pos % len) / len : 0);
    const jumped = pos < this.lastPos - 200 || pos > this.lastPos + sr * 0.5 * Math.max(1, speed);
    if (jumped) { this.drops = []; this.nextSpawn = pos; if (long) this.seen.fill(0); }
    this.lastPos = pos;

    this.levels(pos, len, dt, long, now, active);
    const T = 0.5 / Math.sqrt(speed), hz = T * speed * sr;
    if (active) {
      if (this.nextSpawn < pos) this.nextSpawn = pos;
      let guard = 0;
      while (this.nextSpawn < pos + hz && guard++ < 60 && this.drops.length < 700) this.spawn(len, sr, hz, long, speed);
    }
    // land drops exactly when the playhead reaches the sample they carry
    const D = this.drops; let k = 0;
    for (let i = 0; i < D.length; i++) { const d = D[i]; if (d.target <= pos) this.land(d); else D[k++] = d; }
    D.length = k;
    const dg = Math.exp(-dt * (N <= 64 ? 4.5 : 7));
    for (let i = 0; i < N; i++) { this.glow[i] *= dg; this.rip[i] *= Math.exp(-dt * 3); }
    this.draw(pos, dt, long, active);
  }

  private envAt(x: number) { const s = this.e.sound; return s ? s.env[Math.min(s.env.length - 1, ((((x % s.len) + s.len) % s.len) / s.envHop) | 0)] : 0; }

  private spawn(len: number, sr: number, hz: number, long: boolean, speed: number) {
    const N = this.N, at = this.nextSpawn, e = this.e, rec = e.recording;
    let b: number, target: number, main = true, x0 = 0;
    if (long) {
      const S = len / N, seg = Math.floor(at / S + 1e-6), into = at - seg * S;
      main = into < 2; b = ((seg % N) + N) % N; target = at;
      // the droplet a bottle holds repeats until the playhead reaches the next bottle
      const rep = Math.max(sr * 0.085, dropletLen(len, sr)) * Math.sqrt(speed);
      const nx = at + rep, end = (seg + 1) * S; this.nextSpawn = nx < end - rep * 0.3 ? nx : end + 0.01;
      x0 = main ? 0 : Math.sin(this.order++ * 2.4) * 0.6;
    } else {
      const rate = (3 + 5.5 * Math.pow(N, 0.62)) * Math.sqrt(speed), step = (speed * sr) / rate;
      const o = this.order++, stride = N <= 16 ? 1 : Math.max(1, Math.round(N * 0.381966) | 1);
      b = N > 64 ? (Math.random() * N) | 0 : (o * stride) % N;
      target = Math.floor(at / POUR) * POUR + (b * POUR) / N; if (target < at) target += POUR;
      this.nextSpawn = at + step * (0.7 + 0.6 * Math.random());
      x0 = (Math.random() - 0.5) * 0.3;
    }
    const en = rec ? Math.min(1, Math.pow(e.recLevel * 2, 0.6)) : this.envAt(target);
    if (en < 0.03 && !main) return;
    this.drops.push({ target, hz, b, s: (0.18 + 0.82 * en) * (main ? 1 : 0.55), x0, main });
  }

  private land(d: Drop) {
    const c = this.cells[d.b]; if (!c) return;
    this.glow[d.b] = Math.max(this.glow[d.b], d.s); this.rip[d.b] = Math.min(1.2, this.rip[d.b] + d.s * 0.7); this.seen[d.b] = 1;
    if (this.e.recording) this.tg[d.b] = Math.max(this.tg[d.b], d.s);
    if (c.w > 13 && this.parts.length < 240 && !this.reduce) {
      const n = Math.round((c.w > 40 ? 7 : 3) * d.s), y = this.surf(c, this.lv[d.b]);
      for (let i = 0; i < n; i++) this.parts.push([c.x + c.w / 2, y, (Math.random() - 0.5) * c.w * 2.2, -c.h * (0.5 + Math.random()) * d.s * 1.1, 1, c.c, Math.max(0.8, c.w * 0.028 * (0.5 + Math.random()))]);
    }
  }

  private levels(pos: number, len: number, dt: number, long: boolean, now: number, active: boolean) {
    const s = this.e.sound, p = this.e.params, N = this.N;
    if (this.e.recording) { if (this.recT < 4000) { this.tg.fill(0); this.seen.fill(0); } }
    else if (!s) this.tg.fill(0);
    else if (long) {
      const S = s.len / N, D = Math.min(S, dropletLen(s.len, s.sr));
      for (let i = 0; i < N; i++) this.tg[i] = 0.06 + 0.94 * this.envAt(i * S + D / 2);
      if (active && Math.floor((pos % len) / S) === 0 && this.seen[N - 1]) this.seen.fill(0);
    } else if (now - this.sampleAt > 85 && (active || this.sampleAt === 0 || this.tg[0] === 0 || !this.e.playing)) {
      // freeze-frame one real pour, about 12 times a second
      this.sampleAt = now;
      const st = Math.floor(pos / POUR) * POUR, lv = 0;
      for (let i = 0; i < N; i++) this.tg[i] = lift(tap(s.levels, s.len, N, p.texture, lv, st + (i * POUR) / N + (POUR / N > 1.5 ? 1.01 : 0)));
      if (N <= 64) for (let i = 0; i <= 256; i++) this.ghostT[i] = s.src[((st + Math.min(511, i * 2)) % s.len + s.len) % s.len];
    }
    const a = 1 - Math.exp(-dt * 15);
    for (let i = 0; i < N; i++) this.lv[i] += (this.tg[i] - this.lv[i]) * a;
    if (N <= 64) for (let i = 0; i <= 256; i++) this.ghost[i] += (this.ghostT[i] - this.ghost[i]) * a;
  }

  private draw(pos: number, dt: number, long: boolean, active: boolean) {
    const { g, W, H, N, cells, t } = this, hasSound = !!this.e.sound || this.e.recording;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    const big = N <= 12, mid = N > 12 && N <= 64;
    // halos behind struck bottles
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < N; i++) {
      const gl = this.glow[i]; if (gl < 0.04) continue;
      const c = cells[i], r = c.w * (big ? 1.5 : mid ? 1.9 : 2.8) * (0.7 + 0.5 * gl), y = this.surf(c, this.lv[i]);
      g.globalAlpha = Math.min(1, gl * (big ? 0.5 : mid ? 0.6 : 0.75)); g.drawImage(this.halos[c.c], c.x + c.w / 2 - r, y - r, r * 2, r * 2);
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < N; i++) {
      const c = cells[i], gl = this.glow[i], col = COL[c.c];
      const shake = this.reduce ? 0 : Math.sin(t * 58 + i * 1.7) * gl * Math.min(2.6, c.w * 0.045);
      const x = c.x + shake, y = c.y, sy = this.surf(c, this.lv[i]);
      const dim = long && hasSound && active && !this.seen[i] ? 0.35 : 1;
      if (N > 64) {
        g.globalAlpha = 0.55 + 0.45 * Math.min(1, gl * 1.6); g.drawImage(this.sprites[c.c], x - 2, y - 2, c.w + 4, c.h + 4);
        if (!hasSound) continue;
        const iw = c.w * 0.78, ix = x + c.w * 0.11, bot = y + c.h * 0.96, sh = Math.max(sy, y + c.h * 0.33);
        g.globalAlpha = dim * (0.68 + 0.32 * Math.min(1, gl * 1.3)); g.fillStyle = rgba(col, 1); g.fillRect(ix, sh, iw, bot - sh);
        g.globalAlpha = dim * (0.75 + 0.25 * gl); g.fillStyle = '#fff'; g.fillRect(ix, sh, iw, Math.max(1, c.h * 0.045));
        continue;
      }
      g.globalAlpha = 1;
      const v = N === 1 ? 0 : i % 4;
      this.shape(g, x, y, c.w, c.h, v);
      if (big) { const gr = g.createLinearGradient(x, 0, x + c.w, 0); gr.addColorStop(0, rgba(col, 0.3)); gr.addColorStop(0.3, rgba(col, 0.05)); gr.addColorStop(0.75, rgba(col, 0.05)); gr.addColorStop(1, rgba(col, 0.34)); g.fillStyle = gr; }
      else g.fillStyle = rgba(col, 0.1 + 0.12 * gl);
      g.fill();
      if (hasSound) {
        g.save(); g.clip();
        const amp = this.rip[i] * c.h * (big ? 0.022 : 0.03), y1 = y + c.h;
        g.beginPath(); g.moveTo(x, y1); g.lineTo(x, sy);
        const seg = big ? 18 : 7;
        for (let k = 0; k <= seg; k++) { const u = k / seg; g.lineTo(x + u * c.w, sy + Math.cos((u - 0.5) * 15 - t * 15) * amp * (1 - Math.abs(u - 0.5) * 0.8)); }
        g.lineTo(x + c.w, y1); g.closePath();
        const lg = g.createLinearGradient(0, sy, 0, y1); lg.addColorStop(0, rgba(col, (0.95) * dim)); lg.addColorStop(1, rgba(col, (0.4 + 0.3 * gl) * dim)); g.fillStyle = lg; g.fill();
        g.lineWidth = big ? 2.5 : 1.5; g.strokeStyle = `rgba(255,255,255,${0.9 * dim})`; g.stroke();
        if (big) for (let b = 0; b < 5; b++) { // bubbles rise faster when the bottle is struck
          const u = (t * (0.12 + 0.05 * b) + b * 0.31 + i * 0.17) % 1, by = y1 - u * (y1 - sy); if (y1 - sy < 12) break;
          g.globalAlpha = (0.15 + 0.6 * gl) * (1 - u); g.fillStyle = '#fff'; g.beginPath(); g.arc(x + c.w * (0.22 + ((b * 0.37 + i * 0.13) % 0.56)), by, Math.max(1, c.w * 0.018 * (1 + (b % 3))), 0, TAU); g.fill();
        }
        g.restore();
      }
      this.shape(g, x, y, c.w, c.h, v); g.globalAlpha = 1;
      g.lineWidth = big ? 2.4 : 1.3; g.strokeStyle = gl > 0.5 ? '#fff' : rgba(col.map((q) => Math.min(255, q + 60 + gl * 120)), 0.95); g.stroke();
      if (c.w > 20) { // glass highlight
        g.globalAlpha = 0.55; g.lineCap = 'round'; g.lineWidth = Math.max(1.5, c.w * 0.05); g.strokeStyle = '#fff';
        g.beginPath(); g.moveTo(x + c.w * 0.15, y + c.h * 0.46); g.lineTo(x + c.w * 0.15, y + c.h * 0.7); g.stroke(); g.globalAlpha = 1;
      }
      if (big && hasSound) {
        g.fillStyle = '#fff'; g.font = `700 16px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'top';
        const q = long ? this.lv[i] : unlift(this.lv[i]);
        g.fillText(long ? `${Math.round(q * 100)}%` : (q >= 0 ? '+' : '\u2212') + Math.abs(q).toFixed(2), c.x + c.w / 2, c.y + c.h + 4);
      }
    }
    g.globalAlpha = 1;
    // the original wave threading behind-and-through the levels: what falls between the bottles is lost
    if (!long && hasSound && N <= 64) this.wave(cells, N);
    else if (!long && hasSound && N > 64) this.crest(cells, N);
    this.rain(pos); this.splash(dt);
  }

  private wave(cells: Cell[], N: number) {
    const g = this.g; g.lineWidth = N <= 12 ? 2 : 1.4; g.strokeStyle = 'rgba(255,255,255,.62)'; g.beginPath();
    let row = -1;
    for (let i = 0; i < N; i++) {
      const c = cells[i], nx = cells[i + 1], cw = nx && nx.row === c.row ? nx.x - c.x : i ? cells[1].x - cells[0].x : this.W * 0.5, n = Math.max(3, Math.ceil(256 / N));
      for (let k = 0; k <= n; k++) {
        const u = k / n, q = this.ghost[Math.min(256, Math.round(((i + u) / N) * 256))], x = c.x + c.w / 2 + u * cw, y = this.surf(c, lift(q));
        if (x > this.W) break;
        if (c.row !== row) { g.moveTo(x, y); row = c.row; } else g.lineTo(x, y);
      }
    }
    g.stroke();
  }
  private crest(cells: Cell[], N: number) {
    const g = this.g; g.globalCompositeOperation = 'lighter'; g.lineWidth = 1.2; g.strokeStyle = 'rgba(255,255,255,.4)'; g.beginPath(); let row = -1;
    for (let i = 0; i < N; i++) { const c = cells[i], y = Math.max(this.surf(c, this.lv[i]), c.y + c.h * 0.33), x = c.x + c.w / 2; if (c.row !== row) { g.moveTo(x, y); row = c.row; } else g.lineTo(x, y); }
    g.stroke(); g.globalCompositeOperation = 'source-over';
  }
  private rain(pos: number) {
    const g = this.g; g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
    for (const d of this.drops) {
      const c = this.cells[d.b]; if (!c) continue;
      const u = Math.max(0, Math.min(1, 1 - (d.target - pos) / d.hz)), y1 = this.surf(c, this.lv[d.b]), y0 = c.top - 6, y = y0 + (y1 - y0) * u * u;
      const x = c.x + c.w / 2 + d.x0 * c.w * (1 - u) * 0.9, r = Math.max(0.9, Math.min(13, c.w * (this.N <= 12 ? 0.1 : 0.17)) * (0.35 + 0.75 * d.s)), col = COL[c.c];
      if (r > 2.2) {
        const st = r * (1.7 + 2.2 * u);
        g.globalAlpha = 0.5 * d.s; g.drawImage(this.halos[c.c], x - r * 3, y - r * 3, r * 6, r * 6);
        g.globalAlpha = 1; g.fillStyle = rgba(col.map((q) => Math.min(255, q + 40)), 1); g.beginPath(); g.moveTo(x, y - st); g.bezierCurveTo(x + r * 0.3, y - r * 0.9, x + r, y - r * 0.4, x + r, y + r * 0.1); g.arc(x, y + r * 0.1, r, 0, Math.PI); g.bezierCurveTo(x - r, y - r * 0.4, x - r * 0.3, y - r * 0.9, x, y - st); g.fill();
        g.fillStyle = '#fff'; g.beginPath(); g.arc(x - r * 0.3, y, r * 0.28, 0, TAU); g.fill();
      } else {
        const st = (c.h * 0.25 + 5) * u + 2;
        g.globalAlpha = 0.35 + 0.65 * d.s; g.strokeStyle = rgba(col, 1); g.lineWidth = r * 1.5; g.beginPath(); g.moveTo(x, y - st); g.lineTo(x, y); g.stroke();
        g.fillStyle = '#fff'; g.fillRect(x - r * 0.6, y - r * 0.6, r * 1.2, r * 1.2);
      }
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
  private splash(dt: number) {
    const g = this.g, P = this.parts; let k = 0; g.globalCompositeOperation = 'lighter';
    for (const p of P) {
      p[0] += p[2] * dt; p[1] += p[3] * dt; p[3] += 620 * dt; p[4] -= dt * 2.2; if (p[4] <= 0) continue;
      g.globalAlpha = p[4]; g.fillStyle = rgba(COL[p[5]].map((q) => Math.min(255, q + 70)), 1); g.beginPath(); g.arc(p[0], p[1], p[6], 0, TAU); g.fill(); P[k++] = p;
    }
    P.length = k; g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
}
export const FONT = `"Avenir Next Condensed","Avenir Next","Roboto Condensed","Arial Narrow",system-ui,sans-serif`;
