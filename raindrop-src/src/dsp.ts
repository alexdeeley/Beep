// The Raindrop Machine's sound engine. Pure maths, no browser APIs, so the same
// code runs inside an AudioWorklet, in a fallback node, and in tests.

export const POUR = 512; // source samples per pour: with 512 bottles, every sample gets one
export type Texture = 0 | 1 | 2; // 0 smooth, 1 steps, 2 crushed
export type Mode = 0 | 1; // 0 rapid refill, 1 one long pour
export interface Params {
  bottles: number; speed: number; pitch: number; texture: Texture; mode: Mode;
  tape: boolean; ring: number; width: number; original: boolean;
}

/** Read one source sample at a (possibly fractional) position, blending octave-filtered copies. */
function rd(L: Float32Array[], len: number, lv: number, pos: number): number {
  let i = Math.floor(pos);
  const f = pos - i;
  i %= len; if (i < 0) i += len;
  let k = lv | 0; if (k > 9) k = 9;
  const kf = k < 9 ? lv - k : 0;
  const a = L[k];
  const j = i + 1 === len ? 0 : i + 1;
  let v = f > 1e-6 ? a[i] + (a[j] - a[i]) * f : a[i];
  if (kf > 0.001) {
    const b = L[k + 1];
    const w = f > 1e-6 ? b[i] + (b[j] - b[i]) * f : b[i];
    v += (w - v) * kf;
  }
  return v;
}

/** The signal as rebuilt from only N bottles per pour. This is the actual resampling. */
export function tap(L: Float32Array[], len: number, N: number, tex: Texture, lv: number, pos: number): number {
  const hold = POUR / N;
  const x = pos / hold;
  const i = Math.floor(x);
  if (tex === 0) {
    // band-limit to what N bottles can carry, sample, then rebuild a curve through the bottles
    const l2 = Math.max(lv, 9 - Math.log2(N));
    const f = x - i;
    const p0 = rd(L, len, l2, (i - 1) * hold), p1 = rd(L, len, l2, i * hold);
    const p2 = rd(L, len, l2, (i + 1) * hold), p3 = rd(L, len, l2, (i + 2) * hold);
    return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
  }
  // sample-and-hold: each bottle's value is held until the next bottle
  let v = rd(L, len, lv, i * hold);
  const fs = (x - i) * hold;
  if (fs < 1) { const u = rd(L, len, lv, (i - 1) * hold); v = u + (v - u) * fs; }
  if (tex === 2) {
    const q = Math.pow(2, 2 + Math.log2(N) * 0.6);
    v = Math.round(v * q) / q;
  }
  return v;
}

/** Long pour: N bottles across the whole recording, each holding one short droplet. */
export function dropletLen(len: number, sr: number) { return Math.min(0.05 * sr, (4 * len) / 512); }
export function freezePos(head: number, len: number, N: number, sr: number): number {
  const S = len / N, D = Math.min(S, dropletLen(len, sr));
  const st = Math.floor(head / S) * S;
  return st + ((head - st) % D);
}
function voice(L: Float32Array[], len: number, N: number, tex: Texture, mode: Mode, lv: number, pos: number) {
  if (mode === 0) return tap(L, len, N, tex, lv, pos);
  return tap(L, len, tex === 0 ? 512 : tex === 1 ? 128 : 40, tex, lv, pos);
}

function lowpassPass(x: Float32Array, fc: number, Q: number, rev: boolean) {
  const w = Math.PI * fc, c = Math.cos(w), al = Math.sin(w) / (2 * Q), a0 = 1 + al;
  const b1 = (1 - c) / a0, b0 = b1 / 2, a1 = (-2 * c) / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const n = x.length;
  for (let k = 0; k < n; k++) {
    const i = rev ? n - 1 - k : k;
    const v = x[i];
    const y = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
  }
}
/** Ten copies of the recording, each with half the bandwidth of the last (zero-phase). */
export function buildLevels(src: Float32Array): Float32Array[] {
  const out = [src];
  for (let k = 1; k < 10; k++) {
    const y = Float32Array.from(out[k - 1]);
    const fc = Math.pow(0.5, k) * 0.85;
    lowpassPass(y, fc, 0.54, false); lowpassPass(y, fc, 1.31, false);
    lowpassPass(y, fc, 0.54, true); lowpassPass(y, fc, 1.31, true);
    out.push(y);
  }
  return out;
}

/** Clean up, level and loop-proof a raw recording. */
export function prepare(raw: Float32Array, sr: number): Float32Array {
  const len = Math.floor(raw.length / POUR) * POUR;
  const x = raw.slice(0, len);
  let m = 0; for (let i = 0; i < len; i++) m += x[i];
  m /= len || 1;
  let pk = 0; for (let i = 0; i < len; i++) { x[i] -= m; pk = Math.max(pk, Math.abs(x[i])); }
  const g = Math.min(12, 0.85 / Math.max(pk, 1e-5));
  const f = Math.min(Math.floor(0.006 * sr), len >> 2);
  for (let i = 0; i < len; i++) x[i] *= g * Math.min(1, i / f, (len - 1 - i) / f);
  return x;
}

const RES = [1, 2.71, 4.35, 6.9], RPAN = [-0.25, 0.6, -0.7, 0.85];

export class Machine {
  L: Float32Array[] | null = null; len = 0;
  p: Params = { bottles: 64, speed: 1, pitch: 0, texture: 1, mode: 0, tape: false, ring: 0, width: 0, original: false };
  playing = false; head = 0; loops = 0;
  private gate = 0; private cur = 0; private old = 0; private xf = 0; private H = 1500;
  private sp = 0; private rt = 0; private ab = 0; private rg = 0; private wd = 0; private rf = 200;
  private A = { N: 64, t: 1 as Texture, m: 0 as Mode }; private B = { N: 64, t: 1 as Texture, m: 0 as Mode };
  private nm = 1;
  private dl = new Float32Array(4096); private dw = 0; private lfo = 0;
  private z = new Float64Array(16); private dcx = [0, 0]; private dcy = [0, 0];
  private pendingSeek = -1;
  constructor(public sr: number) {}

  load(L: Float32Array[] | null) {
    this.L = L; this.len = L ? L[0].length : 0;
    this.head = 0; this.loops = 0; this.gate = 0; this.pendingSeek = -1; this.restartGrains();
  }
  seek(pos: number) { this.pendingSeek = pos; }
  private restartGrains() { this.cur = this.old = this.mapped(); this.xf = 0; }
  private mapped() { return this.B.m === 1 && this.len ? freezePos(this.head, this.len, this.B.N, this.sr) : this.head; }

  /** Find the nearby start point that best continues the wave already sounding (WSOLA). */
  private align(target: number): number {
    const L = this.L!, len = this.len, c = this.cur;
    let d = Math.abs(target - c) % len; d = Math.min(d, len - d);
    if (d < 1) return target;
    const search = (arr: Float32Array, base: number, R: number, st: number, W: number, ws: number) => {
      let best = -1e9, bo = 0;
      const c0 = Math.floor(c);
      for (let o = -R; o <= R; o += st) {
        let dot = 0, e = 1e-6;
        for (let k = 0; k < W; k += ws) {
          let i = (c0 + k) % len, j = (base + o + k) % len;
          if (i < 0) i += len; if (j < 0) j += len;
          const b = arr[j]; dot += arr[i] * b; e += b * b;
        }
        const s = dot / Math.sqrt(e) - Math.abs(o) * 1e-7;
        if (s > best) { best = s; bo = o; }
      }
      return bo;
    };
    const R = Math.floor(this.sr * 0.01), t0 = Math.floor(target);
    const o1 = search(L[3], t0, R, 8, R * 2, 8);
    const o2 = search(L[1], t0 + o1, 8, 1, 480, 3);
    return t0 + o1 + o2 + (c - Math.floor(c));
  }

  process(oL: Float32Array, oR: Float32Array) {
    const n = oL.length, sr = this.sr, p = this.p, L = this.L, len = this.len;
    if (!L || !len || (!this.playing && this.gate <= 0)) {
      oL.fill(0); oR.fill(0);
      if (this.pendingSeek >= 0 && len) { this.head = this.pendingSeek % len; this.pendingSeek = -1; this.restartGrains(); }
      return;
    }
    // glide the continuous controls
    const kb = 1 - Math.exp(-n / (0.035 * sr));
    const tsp = p.original ? 0 : Math.log2(p.speed);
    this.sp += (tsp - this.sp) * kb; if (Math.abs(tsp - this.sp) < 1e-4) this.sp = tsp;
    const trt = p.pitch / 12 + (p.tape ? Math.log2(p.speed) : 0);
    this.rt += (trt - this.rt) * kb; if (Math.abs(trt - this.rt) < 1e-4) this.rt = trt;
    this.rg += (p.ring - this.rg) * kb; this.wd += (p.width - this.wd) * kb;
    this.rf += (95 * Math.pow(2, Math.log2(p.bottles) * 0.42) - this.rf) * kb;
    const speed = Math.pow(2, this.sp), ratio = Math.pow(2, this.rt), lv = Math.max(0, this.rt);
    if (this.nm >= 1) {
      this.A = this.B;
      if (p.bottles !== this.B.N || p.texture !== this.B.t || p.mode !== this.B.m) {
        this.B = { N: p.bottles, t: p.texture, m: p.mode }; this.nm = 0;
      }
    }
    // bottle resonators
    const rb: number[] = [], ra1: number[] = [], ra2: number[] = [];
    for (let r = 0; r < 4; r++) {
      const f = Math.min(this.rf * RES[r], sr * 0.4), w = (2 * Math.PI * f) / sr, al = Math.sin(w) / (2 * (26 + r * 8));
      rb.push(al / (1 + al)); ra1.push((-2 * Math.cos(w)) / (1 + al)); ra2.push((1 - al) / (1 + al));
    }
    const ka = 1 / (0.012 * sr), z = this.z, DM = 4095;
    for (let i = 0; i < n; i++) {
      // fade out before any stop or jump, fade in after
      const want = this.playing && this.pendingSeek < 0 ? 1 : 0;
      this.gate += Math.max(-ka, Math.min(ka, want - this.gate));
      if (this.gate <= 0 && this.pendingSeek >= 0) {
        this.head = this.pendingSeek % len; this.pendingSeek = -1; this.restartGrains();
      }
      const tab = p.original ? 1 : 0;
      this.ab += Math.max(-ka, Math.min(ka, tab - this.ab));

      if (this.xf >= this.H) {
        const next = this.align(this.mapped());
        this.old = this.cur; this.cur = next; this.xf = 0;
        this.H = Math.floor((0.036 * sr) / Math.min(1.6, Math.max(0.8, Math.sqrt(ratio))));
      }
      let m = 0;
      if (this.ab < 1) {
        const w = 0.5 - 0.5 * Math.cos((Math.PI * this.xf) / this.H);
        const get = (s: { N: number; t: Texture; m: Mode }) => {
          const a = voice(L, len, s.N, s.t, s.m, lv, this.cur);
          if (w > 0.9999 || this.cur === this.old) return a;
          return a * w + voice(L, len, s.N, s.t, s.m, lv, this.old) * (1 - w);
        };
        m = get(this.B);
        if (this.nm < 1) { m = m * this.nm + get(this.A) * (1 - this.nm); this.nm += ka; }
      } else if (this.nm < 1) this.nm += ka;
      this.cur += ratio; this.old += ratio; this.xf++;

      // resonant glass colour
      let rl = 0, rr = 0;
      if (this.rg > 0.002) for (let r = 0; r < 4; r++) {
        const o = r * 4, y = rb[r] * (m - z[o + 1]) - ra1[r] * z[o + 2] - ra2[r] * z[o + 3];
        z[o + 1] = z[o]; z[o] = m; z[o + 3] = z[o + 2]; z[o + 2] = y;
        const pn = RPAN[r] * this.wd; rl += y * (1 - pn); rr += y * (1 + pn);
      }
      const g = this.rg, dry = m * (1 - 0.45 * g);
      // slow stereo drift
      this.dl[this.dw] = m; this.lfo += 0.23 / sr; if (this.lfo > 1) this.lfo -= 1;
      const dt = (0.013 + 0.003 * Math.sin(2 * Math.PI * this.lfo)) * sr, di = Math.floor(dt), df = dt - di;
      const s0 = this.dl[(this.dw - di) & DM], s1 = this.dl[(this.dw - di - 1) & DM];
      this.dw = (this.dw + 1) & DM;
      const side = (s0 + (s1 - s0) * df) * 0.45 * this.wd;
      let l = dry + side + rl * g * 4.5, r = dry - side + rr * g * 4.5;
      if (this.ab > 0) { const o = tap(L, len, 512, 0, 0, this.head); l += (o - l) * this.ab; r += (o - r) * this.ab; }

      // remove DC, then a soft ceiling so nothing can spike
      const yl = l - this.dcx[0] + 0.9985 * this.dcy[0]; this.dcx[0] = l; this.dcy[0] = yl;
      const yr = r - this.dcx[1] + 0.9985 * this.dcy[1]; this.dcx[1] = r; this.dcy[1] = yr;
      oL[i] = lim(yl) * this.gate; oR[i] = lim(yr) * this.gate;

      if (this.playing) { this.head += speed; if (this.head >= len) { this.head -= len; this.loops++; } }
    }
  }
}
function lim(x: number) {
  const a = Math.abs(x);
  if (a < 0.7) return x;
  return Math.sign(x) * (0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28));
}

/** Built-in demo: a small synthetic singer, so the machine can be tried without a microphone. */
export function demoSound(sr: number): Float32Array {
  const N = Math.floor(sr * 6.4), out = new Float32Array(N);
  const V: Record<string, number[]> = { a: [760, 1200, 2600], o: [450, 820, 2500], e: [480, 1850, 2550], i: [300, 2250, 3000], u: [330, 760, 2350] };
  const notes: [number, number, number, string, string][] = [
    [0, 0.55, 146.8, 'o', 'a'], [0.6, 0.35, 174.6, 'a', 'i'], [1, 0.9, 220, 'e', 'a'], [2, 0.3, 196, 'u', 'e'],
    [2.35, 0.3, 174.6, 'o', 'i'], [2.7, 0.9, 261.6, 'a', 'o'], [3.8, 0.35, 220, 'i', 'a'], [4.2, 0.3, 196, 'e', 'u'], [4.55, 1.6, 146.8, 'a', 'o']];
  for (const [t, d, f0, v0, v1] of notes) {
    const s = new Float64Array(6); let ph = 0;
    const st = Math.floor(t * sr), n = Math.floor(d * sr);
    for (let i = 0; i < n && st + i < N; i++) {
      const u = i / n, tt = i / sr;
      const f = f0 * (1 + 0.012 * Math.sin(2 * Math.PI * 5.2 * tt) * Math.min(1, tt * 3)) * (1 - 0.08 * Math.exp(-tt * 30));
      ph += f / sr; ph -= Math.floor(ph);
      const breath = (Math.random() - 0.5) * (0.12 + 0.9 * Math.exp(-tt * 45));
      const x = (Math.exp(-ph * 9) - 0.11) + breath;
      let y = 0;
      for (let k = 0; k < 3; k++) {
        const fr = V[v0][k] + (V[v1][k] - V[v0][k]) * u, R = Math.exp((-Math.PI * (70 + k * 50)) / sr);
        const q = x * (1 - R) + 2 * R * Math.cos((2 * Math.PI * fr) / sr) * s[k * 2] - R * R * s[k * 2 + 1];
        s[k * 2 + 1] = s[k * 2]; s[k * 2] = q; y += q * [1, 0.7, 0.4][k];
      }
      out[st + i] += y * Math.min(1, tt / 0.02, (d - tt) / 0.09);
    }
  }
  return out;
}
