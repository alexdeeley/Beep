import { AudioMixer } from './AudioMixer';
import { clamp } from './config';
export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
interface Held { midi: number; gain: GainNode; stop: (t: number, rel: number) => void; }
/** The instruments. Each call schedules one note at an exact time on the audio clock. */
export class Voices {
  private ends: number[] = []; private warm: PeriodicWave; private bow: PeriodicWave; private noise: AudioBuffer;
  held: Held[] = []; private done: { t: number; off: () => void }[] = [];
  /** Unplug notes that have finished, so a long run costs no more than a short one. */
  tidy(now: number) { if (this.done.length) this.done = this.done.filter(d => d.t > now || (d.off(), false)); }
  constructor(private mx: AudioMixer) {
    const c = mx.ctx, wave = (f: (n: number) => number, N = 24) => {
      const im = new Float32Array(N + 1); for (let i = 1; i <= N; i++) im[i] = f(i);
      return c.createPeriodicWave(new Float32Array(N + 1), im);
    };
    this.warm = wave(n => Math.pow(n, -1.55) * (n % 2 ? 1 : 0.7));
    this.bow = wave(n => Math.pow(n, -1.25) * (1 + 0.5 * Math.exp(-((n - 4) ** 2) / 4)));
    this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  /** Polyphony limit. Quiet decorative notes give way first. */
  private room(t: number, len: number, limit: number) {
    this.ends = this.ends.filter(e => e > t);
    if (this.ends.length >= limit) return false;
    this.ends.push(t + len); return true;
  }
  private out(t: number, end: number, pan: number, dry: AudioNode, rev: number, del: number) {
    const c = this.mx.ctx, g = c.createGain(), p = c.createStereoPanner();
    g.gain.value = 0;               // a note that arrives late must never start from full level
    p.pan.setValueAtTime(clamp(pan, -0.9, 0.9), t); g.connect(p); p.connect(dry); this.done.push({ t: end + 0.3, off: () => { g.disconnect(); p.disconnect(); } });
    if (rev) { const r = c.createGain(); r.gain.value = rev; p.connect(r); r.connect(this.mx.reverb); }
    if (del) { const r = c.createGain(); r.gain.value = del; p.connect(r); r.connect(this.mx.delay); }
    return g;
  }
  private osc(type: 'sine' | 'triangle' | PeriodicWave, f: number, t: number, end: number, to: AudioNode | AudioParam, gain = 1) {
    const c = this.mx.ctx, o = c.createOscillator();
    if (typeof type === 'string') o.type = type as OscillatorType; else o.setPeriodicWave(type);
    o.frequency.setValueAtTime(f, t); o.start(t); o.stop(end);
    const g = c.createGain(); g.gain.value = gain; o.connect(g);
    if (to instanceof AudioParam) g.connect(to); else g.connect(to);
    return { o, g };
  }
  /** The ball on a ring: struck glass over a soft wooden tap. */
  strike(t: number, midi: number, force: number, pan: number, color: number) {
    if (!this.room(t, 2.2, 54)) return;
    const f = mtof(midi), len = 1.1 + (84 - midi) * 0.03 + force, end = t + len + 0.4;
    const v = 0.11 + 0.17 * force, g = this.out(t, end, pan, this.mx.strikes, 0.5, 0.22);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.004); g.gain.setTargetAtTime(0, t + 0.005, len / 3.6);
    const a = this.osc('sine', f, t, end, g);
    const ratio = [2, 3, 4][color % 3];
    const m = this.osc('sine', f * ratio, t, end, a.o.frequency, 0);
    m.g.gain.setValueAtTime(f * (0.8 + 3 * force), t); m.g.gain.setTargetAtTime(f * 0.08, t, 0.07 + 0.09 * force);
    const h = this.osc('sine', f * 2.003, t, t + 0.9, g, 0); h.g.gain.setValueAtTime(0.28 * force, t); h.g.gain.setTargetAtTime(0, t, 0.13);
    const k = this.osc('triangle', 190 + 90 * force, t, t + 0.12, g, 0);
    k.g.gain.setValueAtTime(0.5, t); k.g.gain.setTargetAtTime(0, t, 0.014); k.o.frequency.setTargetAtTime(90, t, 0.02);
  }
  bell(t: number, midi: number, vel: number, pan: number, bright = 0.5, long = 2.6, bus: AudioNode = this.mx.keys) {
    if (!this.room(t, long, 44)) return;
    const f = mtof(midi), end = t + long + 0.5, g = this.out(t, end, pan, bus, 0.75, 0.3);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.005); g.gain.setTargetAtTime(0, t + 0.006, long / 4);
    const a = this.osc('sine', f, t, end, g);
    const m = this.osc('sine', f * 3.5, t, end, a.o.frequency, 0);
    m.g.gain.setValueAtTime(f * 2.6 * bright, t); m.g.gain.setTargetAtTime(0, t, 0.28);
    const b = this.osc('sine', f * 2.0015, t, end, g, 0); b.g.gain.setValueAtTime(0.42 * bright, t); b.g.gain.setTargetAtTime(0, t, long / 9);
  }
  pluck(t: number, midi: number, vel: number, pan: number, bright: number) {
    if (!this.room(t, 0.9, 36)) return;
    const c = this.mx.ctx, f = mtof(midi), g = this.out(t, t + 1.2, pan, this.mx.keys, 0.3, 0.34), lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 1.2; lp.connect(g);
    lp.frequency.setValueAtTime(f * (2.6 + 8 * bright), t); lp.frequency.setTargetAtTime(f * 1.1, t, 0.11);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.006); g.gain.setTargetAtTime(0, t + 0.01, 0.19);
    this.osc(this.warm, f, t, t + 1.2, lp, 0.8); this.osc('triangle', f * 1.004, t, t + 1.2, lp, 0.6);
  }
  bass(t: number, midi: number, vel: number, len: number) {
    const f = mtof(midi), end = t + len + 1.6, g = this.out(t, end, 0, this.mx.low, 0.06, 0);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.05); g.gain.setTargetAtTime(vel * 0.62, t + 0.06, 0.9); g.gain.setTargetAtTime(0, t + len, 0.32);
    this.osc('sine', f, t, end, g, 0.62);
    // upper partials so the bass line can still be heard on a phone speaker
    this.osc('triangle', f * 2, t, end, g, 0.34); this.osc(this.warm, f * 2.004, t, end, g, 0.2);
  }
  bow1(t: number, midi: number, vel: number, len: number, pan: number) {
    if (!this.room(t, len, 40)) return;
    const c = this.mx.ctx, f = mtof(midi), end = t + len + 3, g = this.out(t, end, pan, this.mx.music, 0.7, 0.05), lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(900, t); lp.frequency.setTargetAtTime(2600, t, len * 0.35); lp.Q.value = 0.3; lp.connect(g);
    g.gain.setValueAtTime(0, t); g.gain.setTargetAtTime(vel, t, len * 0.28); g.gain.setTargetAtTime(0, t + len, 0.8);
    const vib = c.createOscillator(), vg = c.createGain(); vib.frequency.value = 5.1; vg.gain.setValueAtTime(0, t); vg.gain.setTargetAtTime(f * 0.0032, t + 0.7, 0.6);
    vib.connect(vg); vib.start(t); vib.stop(end);
    for (const d of [-0.0022, 0.0019]) { const o = this.osc(this.bow, f * (1 + d), t, end, lp, 0.5); vg.connect(o.o.frequency); }
  }
  thump(t: number, vel: number) {
    const g = this.out(t, t + 0.9, 0, this.mx.low, 0.05, 0);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.006); g.gain.setTargetAtTime(0, t + 0.02, 0.11);
    const o = this.osc('sine', 92, t, t + 0.9, g); o.o.frequency.setTargetAtTime(47, t, 0.035);
  }
  /** One engraved mark passing under the finger: a tiny dry click, like the detent of a dial. */
  click(t: number, vel: number, tone: number) {
    const c = this.mx.ctx, end = t + 0.06, g = this.out(t, end, 0, this.mx.strikes, 0.04, 0);
    g.gain.setValueAtTime(vel, t);
    const n = c.createBufferSource(), bp = c.createBiquadFilter(), ng = c.createGain();
    n.buffer = this.noise; bp.type = 'bandpass'; bp.frequency.value = 3200 * tone; bp.Q.value = 2.5;
    ng.gain.setValueAtTime(0, t); ng.gain.linearRampToValueAtTime(1, t + 0.0008); ng.gain.setTargetAtTime(0, t + 0.001, 0.0035);
    n.connect(bp); bp.connect(ng); ng.connect(g); n.start(t, Math.random() * 0.9); n.stop(end);
    const b = this.osc('sine', 1700 * tone, t, end, g, 0);
    b.g.gain.setValueAtTime(0, t); b.g.gain.linearRampToValueAtTime(0.35, t + 0.001); b.g.gain.setTargetAtTime(0, t + 0.002, 0.006);
  }
  /** A ring snapping: a dry crack, a glassy ping as it lets go, and a short drop in the floor under it. */
  snap(t: number, vel: number, pan: number) {
    const c = this.mx.ctx, end = t + 0.9, g = this.out(t, end, pan, this.mx.strikes, 0.35, 0);
    g.gain.setValueAtTime(vel, t);
    // crack: white noise, bright, gone in a few milliseconds
    const n = c.createBufferSource(), hp = c.createBiquadFilter(), ng = c.createGain();
    n.buffer = this.noise; n.playbackRate.value = 1.3; hp.type = 'highpass'; hp.frequency.value = 1900; hp.Q.value = 0.7;
    ng.gain.setValueAtTime(0, t); ng.gain.linearRampToValueAtTime(1.1, t + 0.0015); ng.gain.setTargetAtTime(0, t + 0.002, 0.009);
    n.connect(hp); hp.connect(ng); ng.connect(g); n.start(t, Math.random() * 0.5); n.stop(t + 0.12);
    // ping: the same noise rung through a narrow band, falling as the pieces fly
    const rn = c.createBufferSource(), bp = c.createBiquadFilter(), rg = c.createGain();
    rn.buffer = this.noise; bp.type = 'bandpass'; bp.Q.value = 14;
    bp.frequency.setValueAtTime(4200, t); bp.frequency.exponentialRampToValueAtTime(2300, t + 0.18);
    rg.gain.setValueAtTime(0, t); rg.gain.linearRampToValueAtTime(2.4, t + 0.002); rg.gain.setTargetAtTime(0, t + 0.004, 0.05);
    rn.connect(bp); bp.connect(rg); rg.connect(g); rn.start(t, Math.random() * 0.5); rn.stop(t + 0.4);
    // body: a quick pitch drop you feel as much as hear
    const b = this.osc('sine', 150, t, t + 0.35, g, 0); b.o.frequency.setTargetAtTime(38, t, 0.03);
    b.g.gain.setValueAtTime(0, t); b.g.gain.linearRampToValueAtTime(0.9, t + 0.003); b.g.gain.setTargetAtTime(0, t + 0.01, 0.06);
  }
  private hiss(t: number, len: number, f0: number, f1: number, vel: number, pan: number, q: number, rise: boolean, rev: number) {
    const c = this.mx.ctx, n = c.createBufferSource(), bp = c.createBiquadFilter(), g = this.out(t, t + len * 1.8, pan, this.mx.keys, rev, 0);
    n.buffer = this.noise; n.loop = true; bp.type = 'bandpass'; bp.Q.value = q;
    bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + len);
    g.gain.setValueAtTime(0.0001, t);
    if (rise) { g.gain.exponentialRampToValueAtTime(vel, t + len * 0.45); g.gain.setTargetAtTime(0, t + len * 0.45, len * 0.16); }
    else { g.gain.linearRampToValueAtTime(vel, t + 0.004); g.gain.setTargetAtTime(0, t + 0.005, len / 4); }
    n.connect(bp); bp.connect(g); n.start(t, (t * 7.3) % 0.9); n.stop(t + len * 1.8);
  }
  grain(t: number, vel: number, pan: number) { this.hiss(t, 0.09, 7800, 7000, vel, pan, 1.4, false, 0.15); }
  sweep(t: number, vel: number, pan: number) { this.hiss(t, 1.7, 900, 6200, vel, pan, 0.8, true, 0.8); }
  /** Change the sustained chord. Shared notes keep ringing; only the voices that move are re-sounded. */
  setPad(t: number, notes: number[], attack: number, release: number, level: number) {
    const keep = this.held.filter(h => notes.includes(h.midi));
    for (const h of this.held) if (!keep.includes(h)) h.stop(t, release);
    this.held = keep;
    for (const m of notes) if (!keep.some(h => h.midi === m)) this.held.push(this.padNote(t, m, attack, level));
  }
  private padNote(t: number, midi: number, attack: number, level: number): Held {
    const c = this.mx.ctx, f = mtof(midi), g = c.createGain(), os: OscillatorNode[] = [];
    g.gain.value = 0; g.gain.setValueAtTime(0, t); g.gain.setTargetAtTime(level * (midi > 70 ? 0.8 : 1), t, attack / 2.5); g.connect(this.mx.pad);
    const add = (w: PeriodicWave | 'sine', fr: number, v: number) => {
      const o = c.createOscillator(), og = c.createGain(); if (typeof w === 'string') o.type = w as OscillatorType; else o.setPeriodicWave(w);
      o.frequency.value = fr; og.gain.value = v; o.connect(og); og.connect(g); o.start(t); os.push(o);
    };
    add(this.warm, f * 0.9975, 0.55); add(this.warm, f * 1.0024, 0.55); add('sine', f, 0.35);
    return { midi, gain: g, stop: (at, rel) => { g.gain.setTargetAtTime(0, at, rel / 2.5); for (const o of os) o.stop(at + rel * 3); this.done.push({ t: at + rel * 3 + 0.3, off: () => g.disconnect() }); } };
  }
}
