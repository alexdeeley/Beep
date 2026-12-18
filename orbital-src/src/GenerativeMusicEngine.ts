import { AudioMixer } from './AudioMixer';
import { Voices } from './Voices';
import { Chord, Movement, MOVEMENTS, voice, bassNote, ladder, common, euclid } from './Harmony';
import { clamp } from './config';
export interface Heard { t: number; midi: number; angle: number; serial: number; kind: 'strike' | 'escape'; chord: number; }
interface Orbit { period: number; phase: number; midi: number; pan: number; kind: number; }
interface ChordState { chord: Chord; pad: number[]; bass: number; }
type Mode = 'off' | 'play' | 'ending' | 'memory';
const ORBIT_PERIODS = [7, 11, 13, 9, 17, 10, 19, 15, 23, 21];
/**
 * The composer. It owns harmony and time; the game only tells it what happened.
 * Everything is scheduled on the audio clock from a timer, never from the drawing loop.
 */
export class GenerativeMusicEngine {
  mode: Mode = 'off'; heard: Heard[] = []; chords: ChordState[] = []; onMemory: (i: number, t: number) => void = () => {};
  layers = 0; memoryEnd = 0; memoryNotes: number[] = [];
  private v: Voices; private step = 0; private next = 0; private bpm = 70;
  private mov!: Movement; private ci = 0; private recentMov: Movement[] = [];
  private cur!: ChordState; private sinceChord = 0; private orbits: Orbit[] = [];
  private pendingEscape: { angle: number; chain: number } | null = null;
  private lastMidi = 72; private motif: number[] = [];
  private energy = 0; private spin = 0; private tension = 0; private angles = [0, 0, 0]; private ctlAt = 0;
  private plan: { t: number; run: (t: number) => void }[] = []; private started = 0;
  constructor(public mx: AudioMixer, private clock: () => number, private rnd: () => number = Math.random) { this.v = new Voices(mx); }

  begin() {
    const t = this.clock() + 0.08;
    this.plan = []; this.heard = []; this.chords = []; this.orbits = []; this.layers = 0; this.motif = [];
    this.step = 0; this.next = t; this.bpm = 70; this.energy = 0; this.tension = 0; this.started = t; this.pendingEscape = null;
    this.mov = MOVEMENTS[Math.floor(this.rnd() * MOVEMENTS.length)]; this.recentMov = [this.mov]; this.ci = 0;
    this.mode = 'play';
    this.harmony(t, this.mov.chords[0], 2.2);
  }
  silence(rel = 0.6) { this.plan = []; this.mode = 'off'; this.v.setPad(this.clock(), [], 1, rel, 0); }

  // ------------------------------------------------------------------ harmony
  private harmony(t: number, c: Chord, attack: number) {
    const bass = bassNote(c.bass, this.cur ? this.cur.bass : 40);
    const pad = voice(c, this.layers >= 7 ? 5 : 4, this.cur ? this.cur.pad : [], bass);
    this.cur = { chord: c, pad, bass }; this.chords.push(this.cur); this.sinceChord = 0;
    this.v.setPad(t, pad, attack, 1.9, 0.052);
    this.v.bass(t, bass, this.layers >= 1 ? 0.25 : 0.15, this.layers >= 1 ? 3.4 : 5);
    if (this.layers >= 5) {                                   // a bowed line doubling the top voice
      const len = 60 / this.bpm * 7; this.v.bow1(t, pad[pad.length - 1] + (pad[pad.length - 1] < 68 ? 12 : 0), 0.05, len, 0.25);
      if (this.layers >= 12) this.v.bow1(t, pad[0] - (pad[0] > 57 ? 12 : 0), 0.06, len, -0.3);
    }
    if (this.layers >= 10) {                                  // high shimmer
      const hi = ladder(c, 84, 96, pad); for (let i = 0; i < 3 && hi.length; i++) this.v.bow1(t + i * 0.5, hi[(i * 2 + this.ci) % hi.length], 0.011, 3.5, i - 1);
    }
  }
  private advance(t: number, attack: number, newMovement: boolean) {
    if (newMovement) {
      const opts = MOVEMENTS.filter(m => !this.recentMov.includes(m))
        .map(m => ({ m, s: common(this.cur.chord, m.chords[0]) + this.rnd() * 0.9 })).sort((a, b) => b.s - a.s);
      this.mov = opts[0].m; this.recentMov = [this.mov, ...this.recentMov].slice(0, 3); this.ci = 0;
    } else this.ci = (this.ci + 1) % this.mov.chords.length;
    this.harmony(t, this.mov.chords[this.ci], attack);
  }

  // ------------------------------------------------------------------ what the game tells us
  /** x, y: where on the ring (-1..1). Higher on screen is higher in pitch; left and right are the stereo field. */
  strike(x: number, y: number, force: number, angle: number, serial: number) {
    if (this.mode !== 'play') return;
    const t = this.clock() + 0.01, base = [62, 67, 72][serial % 3];
    const notes = ladder(this.cur.chord, base, base + 19, this.cur.pad); if (!notes.length) return;
    const want = base + (0.5 - y * 0.5) * 19;
    // stay near the place struck, but prefer a step from the last note over a leap, and never a repeat
    let best = notes[0], cost = Infinity;
    for (const m of notes) {
      const leap = Math.abs(m - this.lastMidi);
      const c = Math.abs(m - want) + leap * 0.28 + (m === this.lastMidi ? 5 : 0) + (this.cur.chord.tones.includes(m % 12) ? 0 : 0.8);
      if (c < cost) { cost = c; best = m; }
    }
    this.lastMidi = best; this.motif.push(best); if (this.motif.length > 8) this.motif.shift();
    this.v.strike(t, best, force, x * 0.8, serial);
    this.remember({ t: t - this.started, midi: best, angle, serial, kind: 'strike', chord: this.chords.length - 1 });
  }
  /** A mark on the turning ring passing the finger. Each ring has its own click pitch. */
  detent(force: number, serial: number) {
    if (this.mode !== 'play') return;
    this.v.click(this.clock() + 0.005, 0.1 + 0.12 * force, [1, 0.84, 1.19][serial % 3]);
  }
  escape(angle: number, serial: number, chain: number) {
    if (this.mode !== 'play') return;
    const t = this.clock() + 0.01;
    this.layers++;
    // instant answer: a fifth from the chord still sounding. The full event lands on the next beat division.
    const notes = ladder(this.cur.chord, 67, 91, this.cur.pad), n = notes[Math.floor(notes.length * 0.45)] ?? 74;
    this.v.bell(t, n, 0.16, Math.cos(angle) * 0.6, 0.8, 3.2); this.v.bell(t, n - 12, 0.09, 0, 0.3, 3.2);
    this.v.snap(t, 0.22 + 0.03 * Math.min(chain, 4), Math.cos(angle) * 0.7);
    this.v.thump(t, 0.34); this.v.sweep(t, 0.045, Math.cos(angle) * 0.5);
    this.remember({ t: t - this.started, midi: n, angle, serial, kind: 'escape', chord: this.chords.length - 1 });
    this.pendingEscape = { angle, chain };
    // and the escaped ring leaves a voice behind: one note on its own loop length, drifting against the rest
    const i = this.layers - 1;
    this.orbits.push({ period: ORBIT_PERIODS[i % 10], phase: this.step + 4, midi: 69 + ((i * 7) % 24), pan: Math.cos(angle) * 0.75, kind: i % 3 });
    if (this.orbits.length > 10) this.orbits.shift();
  }
  control(speed01: number, omega: number[], angles: number[], tension: number) {
    this.energy = clamp(speed01, 0, 1); this.angles = angles; this.tension = tension;
    const s = Math.min(1, Math.abs(omega[0]) / 6); this.spin += (s - this.spin) * (s > this.spin ? 0.25 : 0.04);
    const t = this.clock(); if (t < this.ctlAt || this.mode === 'off') return; this.ctlAt = t + 0.06;
    const m = this.mx, playing = this.mode === 'play';
    const open = playing ? (1 + 0.35 * Math.sin(angles[0])) * (1 + 1.5 * this.spin) * (1 - 0.62 * tension) : 1.3;
    m.padFilter.frequency.setTargetAtTime(clamp((900 + 1300 * this.energy + 70 * Math.min(12, this.layers)) * open, 220, 7000), t, 0.22);
    m.keysFilter.frequency.setTargetAtTime(playing ? 12000 * (1 - 0.8 * tension)   : 12000, t, 0.2);
    m.padPan.pan.setTargetAtTime(Math.sin(angles[1]) * 0.35, t, 0.2);
  }
  private remember(h: Heard) {
    this.heard.push(h);
    if (this.heard.length > 1400) this.heard = this.heard.filter((e, i) => e.kind === 'escape' || i % 2);
  }

  // ------------------------------------------------------------------ time
  /** Call often; it fills the next stretch of time and returns. */
  tick(ahead = 0.14) {
    const horizon = this.clock() + ahead; this.v.tidy(this.clock());
    if (this.mode === 'play') {
      if (this.next < this.clock() - 0.3) this.next = this.clock() + 0.05;       // after an interruption, don't rush to catch up
      while (this.next < horizon) { this.onStep(this.next); this.next += 15 / this.bpm; this.step++; }
    }
    while (this.plan.length && this.plan[0].t < horizon) { const p = this.plan.shift()!; p.run(Math.max(p.t, this.clock())); }
    if (this.mode === 'memory' && !this.plan.length) this.mode = 'ending';
  }
  private onStep(t: number) {
    const s = this.step, L = this.layers, e = this.energy, v = this.v, beat = s % 16;
    const goal = 70 + 22 * e; if (Math.abs(goal - this.bpm) > 0.4) { this.bpm += clamp(goal - this.bpm, -0.15, 0.15); if (beat === 0) this.mx.tempo(this.bpm, t); }
    this.sinceChord++;
    if (this.pendingEscape && s % 2 === 0) this.flourish(t);
    else if (this.sinceChord >= 64 && beat === 0) this.advance(t, 1.6, false);
    const c = this.cur, hush = 1 - 0.55 * this.tension;
    // bass re-articulation
    if (L >= 1 && this.sinceChord > 4 && (beat === 0 || (L >= 4 && beat === 10))) v.bass(t, c.bass + (beat === 10 ? 12 : 0), beat ? 0.11 : 0.2, beat ? 0.5 : 1.8);
    // arpeggio: a fixed figure read against the current chord; ring speed and ball speed make it busier
    if (L >= 2) {
      const hits = Math.round(clamp(3 + L * 0.35 + 5 * e + 5 * this.spin, 3, 13));
      if (euclid(beat, hits, 16)) {
        const lad = ladder(c.chord, 62, 86, c.pad), k = this.mov.arp[(Math.floor(s / 2)) % 8] + (Math.floor(s / 32) % 2 ? 2 : 0);
        if (lad.length) v.pluck(t, lad[k % lad.length], (beat % 4 ? 0.06 : 0.085) * hush, Math.sin(s * 0.39) * 0.55, 0.25 + 0.5 * e + 0.25 * this.spin);
      }
    }
    // the player's own recent notes come back as a quiet answer an octave up
    if (L >= 3 && this.motif.length > 3 && s % 32 >= 20 && s % 2 === 0) {
      const want = this.motif[(Math.floor((s % 32) / 2)) % this.motif.length] + 12, lad = ladder(c.chord, 74, 96, c.pad);
      if (lad.length) v.bell(t, lad.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)), 0.035 * hush, 0.5, 0.35, 1.6);
    }
    // looping voices left by escaped rings
    for (const o of this.orbits) if (s >= o.phase && (s - o.phase) % o.period === 0) {
      const lad = ladder(c.chord, 64, 98, c.pad); if (!lad.length) continue;
      const n = lad.reduce((a, b) => (Math.abs(b - o.midi) < Math.abs(a - o.midi) ? b : a));
      const g = 0.062 / Math.sqrt(1 + this.orbits.length * 0.28) * hush;
      if (o.kind === 1) v.pluck(t, n, g * 1.15, o.pan, 0.5); else v.bell(t, n, g, o.pan, o.kind ? 0.8 : 0.3, o.kind ? 1.8 : 2.8);
    }
    // pulse
    if (L >= 6) { if (beat === 0 || beat === 8) v.thump(t, 0.2 + 0.06 * e); else if (L >= 9 && beat === 14) v.thump(t, 0.09); }
    if (L >= 8 && beat % 4 === 2) v.grain(t, 0.02 + 0.014 * e, Math.sin(s) * 0.6);
    if (L >= 11 && e > 0.35 && beat % 2 === 1) v.grain(t, 0.009, Math.cos(s) * 0.7);
    // light running out: a heartbeat
    if (this.tension > 0.35 && (beat % 8 === 0 || beat % 8 === 2)) v.thump(t, 0.3 * this.tension * (beat % 8 ? 0.6 : 1));
  }
  /** The escape, in time: new harmony, then a run of bells climbing through it. */
  private flourish(t: number) {
    const p = this.pendingEscape!; this.pendingEscape = null;
    this.advance(t, 0.5, this.layers % 4 === 0);
    const c = this.cur, lad = ladder(c.chord, 64, 98, c.pad), q = 15 / this.bpm, n = Math.min(5 + p.chain * 2, 10);
    const start = Math.floor(this.rnd() * 3), dir = Math.cos(p.angle);
    for (let i = 0; i < n; i++) {
      const k = Math.min(lad.length - 1, start + i + (i % 3 === 2 ? 1 : 0));
      if (lad.length) this.v.bell(t + i * q * 0.5, lad[k], 0.1 * (0.6 + 0.4 * i / n), dir * (i / n * 1.4 - 0.4), 0.4 + 0.05 * i, 2.8);
    }
    const f = this.mx.padFilter.frequency; f.setTargetAtTime(4600, t, 0.12); this.ctlAt = t + 0.7;    // the chord blooms, then settles
  }

  // ------------------------------------------------------------------ the ending
  /** Suspend, resolve, let it ring; then play back the run in miniature. */
  finish() {
    if (this.mode !== 'play') return;
    const t = this.clock() + 0.05; this.mode = 'ending'; this.plan = []; this.pendingEscape = null; this.layers = Math.min(this.layers, 8); this.tension = 0;
    this.cadence(t, 2.3, this.mov);
    if (this.heard.length >= 4) this.memory(t + 8.2);
  }
  private cadence(t: number, sus: number, m: Movement) {
    const v = this.v;
    this.harmonyPlain(t, m.dominant, 0.6, 0.17, sus);
    this.plan.push({ t: t + sus, run: at => {
      this.harmonyPlain(at, m.home, 0.9, 0.26, 4.6);
      const lad = ladder(m.home, 60, 91, this.cur.pad);
      for (let i = 0; i < 6; i++) v.bell(at + 0.12 + i * 0.27 + i * i * 0.025, lad[Math.min(lad.length - 1, i * 2)], 0.085, i * 0.24 - 0.6, 0.3, 4.6);
    } }, { t: t + sus + 5.6, run: at => v.setPad(at, [], 1, 3.2, 0) });
    this.plan.sort((a, b) => a.t - b.t);
  }
  private harmonyPlain(t: number, c: Chord, attack: number, bv: number, len: number) {
    const bass = bassNote(c.bass, this.cur.bass), pad = voice(c, 5, this.cur.pad, bass);
    this.cur = { chord: c, pad, bass }; this.v.setPad(t, pad, attack, 1.8, 0.052); this.v.bass(t, bass, bv, len);
  }
  /** Up to six chords from the run, three seconds each, with the notes the ball played over them. */
  memory(t: number) {
    const groups = new Map<number, number[]>();
    this.heard.forEach((h, i) => { const a = groups.get(h.chord) || []; a.push(i); groups.set(h.chord, a); });
    const all = [...groups.entries()].filter(([, a]) => a.length > 1); if (!all.length) return;
    const n = Math.min(6, all.length), q = 60 / 84 / 4; this.memoryNotes = [];
    for (let k = 0; k < n; k++) {
      const [ci, ids] = all[n === 1 ? 0 : Math.round(k * (all.length - 1) / (n - 1))], st = this.chords[ci], at = t + k * 16 * q;
      const h = this.heard, t0 = h[ids[0]].t, span = Math.max(0.5, h[ids[ids.length - 1]].t - t0), used = new Set<number>();
      const keep = ids.filter((id, j) => h[id].kind === 'escape' || j % Math.ceil(ids.length / 8) === 0);
      this.plan.push({ t: at - 0.02, run: x => { this.cur = st; this.v.setPad(x, st.pad, 0.7, 1.4, 0.04); this.v.bass(x, st.bass, 0.18, 2.3); } });
      for (const id of keep) {
        let s = Math.round((h[id].t - t0) / span * 14); while (used.has(s) && s < 15) s++; if (used.has(s)) continue; used.add(s);
        const at2 = at + s * q; this.memoryNotes.push(id);
        this.plan.push({ t: at2, run: x => {
          if (h[id].kind === 'escape') { this.v.bell(x, h[id].midi, 0.12, Math.cos(h[id].angle) * 0.7, 0.7, 3.4); this.v.bell(x, h[id].midi + 12, 0.04, 0, 0.5, 3.4); }
          else this.v.bell(x, h[id].midi, 0.085, Math.cos(h[id].angle) * 0.7, 0.35, 2.4);
          this.onMemory(id, x);
        } });
      }
    }
    const end = t + n * 16 * q; this.memoryEnd = end + 6;
    const mov = this.mov; this.plan.push({ t: end, run: x => this.cadence(x, 1.7, mov) });
    this.plan.sort((a, b) => a.t - b.t);
    this.mode = 'memory';
  }
  replayMemory() { this.plan = []; this.memory(this.clock() + 0.2); }
}

