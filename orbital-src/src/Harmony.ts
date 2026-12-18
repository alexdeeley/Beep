/** Chords, progressions and voice leading. Pure data and functions: no audio in here. */
export interface Chord { name: string; bass: number; tones: number[]; melody: number[]; }
export interface Movement { name: string; chords: Chord[]; dominant: Chord; home: Chord; arp: number[]; }
const PC: Record<string, number> = { C: 0, Db: 1, 'C#': 1, D: 2, Eb: 3, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, Ab: 8, 'G#': 8, A: 9, Bb: 10, B: 11 };
// intervals above the root, most characteristic first; the root itself is left to the bass
const Q: Record<string, number[]> = {
  maj9: [4, 11, 2, 7], 'maj9#11': [4, 11, 2, 6], m9: [3, 10, 2, 7], m11: [3, 10, 5, 7],
  '6/9': [4, 9, 2, 7], '13sus': [5, 10, 2, 9], m69: [3, 9, 2, 7],
};
function chord(sym: string, scale: number[]): Chord {
  const [main, slash] = sym.split('|');
  const m = /^([A-G][b#]?)(.*)$/.exec(main)!;
  const root = PC[m[1]], tones = Q[m[2]].map(i => (root + i) % 12);
  // Melody notes: add chord tones, then scale tones, and refuse any that would sit a semitone from one
  // already chosen. What remains is always a five-note scale, so any two notes sound well together.
  const melody: number[] = [];
  for (const p of [...tones, root, ...scale]) {
    if (!melody.some(q => [0, 1, 11].includes((p - q + 12) % 12))) melody.push(p);
  }
  return { name: main + (slash ? '/' + slash : ''), bass: slash ? PC[slash] : root, tones, melody };
}
function movement(name: string, scaleNotes: string, seq: string, dominant: string, home: string, arp: number[]): Movement {
  const scale = scaleNotes.split(' ').map(n => PC[n]);
  return { name, chords: seq.split(' ').map(s => chord(s, scale)), dominant: chord(dominant, scale), home: chord(home, scale), arp };
}
export const MOVEMENTS: Movement[] = [
  movement('D Lydian', 'D E F# G# A B C#', 'Dmaj9#11 Bm11 F#m11 E6/9 Dmaj9 C#m11 Bm9 E6/9|G#', 'E13sus', 'Amaj9', [0, 2, 4, 3, 5, 4, 2, 1]),
  movement('B Aeolian', 'B C# D E F# G A', 'Bm9 Gmaj9#11 Dmaj9|F# Em9 F#m11 Gmaj9 A6/9 A13sus', 'A13sus', 'Dmaj9', [0, 1, 3, 2, 4, 3, 5, 2]),
  movement('E Dorian', 'E F# G A B C# D', 'Em9 A6/9 Gmaj9#11 F#m11 Em69 Bm11 Gmaj9 A13sus', 'A13sus', 'Dmaj9', [0, 3, 1, 4, 2, 5, 3, 4]),
  movement('Bb Lydian', 'Bb C D E F G A', 'Bbmaj9#11 Am11 Gm9 C6/9 Dm9 Fmaj9|A Bbmaj9 C13sus', 'C13sus', 'Fmaj9', [0, 2, 1, 3, 5, 4, 3, 2]),
  movement('Eb Lydian', 'Eb F G A Bb C D', 'Ebmaj9#11 Dm11 Cm9 F6/9 Gm9 Bbmaj9|D Ebmaj9 F13sus', 'F13sus', 'Bbmaj9', [0, 4, 2, 5, 3, 1, 2, 4]),
  movement('A Lydian', 'A B C# D# E F# G#', 'Amaj9#11 G#m11 F#m9 B6/9 C#m9 Emaj9|G# Amaj9 B13sus', 'B13sus', 'Emaj9', [0, 1, 2, 4, 3, 5, 4, 1]),
];
const has = (c: Chord, p: number) => c.tones.includes(p) || c.bass === p;
export const common = (a: Chord, b: Chord) => [...new Set([...a.tones, a.bass])].filter(p => has(b, p)).length;

const LO = 50, HI = 78;
/** Is this a clean voicing over this bass note? Wide at the bottom, no semitone or minor-ninth clashes. */
export function clean(v: number[], bass: number): boolean {
  for (let i = 0; i < v.length; i++) {
    if ((v[i] - bass) % 12 === 1) return false;
    for (let j = 0; j < i; j++) { const d = v[i] - v[j]; if (d === 1 || d === 13) return false; }
    if (i) {
      const d = v[i] - v[i - 1];
      if (d > 9 || d < (v[i - 1] < 55 ? 5 : v[i - 1] < 60 ? 3 : 2)) return false;
    }
  }
  return true;
}
/** Try every playable voicing and keep the one where the voices travel least and the top line sings. */
export function voice(c: Chord, n: number, prev: number[], bass: number): number[] {
  const pool: number[] = [];
  for (let m = LO; m <= HI; m++) if (c.tones.includes(m % 12)) pool.push(m);
  let best: number[] = [], bestCost = Infinity;
  const pick: number[] = [];
  const score = () => {
    if (!c.tones.every(t => pick.some(p => p % 12 === t)) || !clean(pick, bass)) return;
    const mean = pick.reduce((s, x) => s + x, 0) / n;
    let cost = Math.abs(mean - 64) * 0.5;
    if (prev.length) {
      for (let i = 0; i < n; i++) {
        const q = prev.length === n ? Math.abs(pick[i] - prev[i]) : Math.min(...prev.map(p => Math.abs(p - pick[i])));
        cost += q + q * q * 0.12;
      }
      const top = pick[n - 1] - prev[prev.length - 1];
      if (top === 0) cost += 1.6;
      if (Math.abs(top) > 5) cost += 4;
    } else cost += Math.abs(pick[0] - 54);
    if (cost < bestCost) { bestCost = cost; best = pick.slice(); }
  };
  const go = (from: number) => {
    if (pick.length === n) { score(); return; }
    for (let i = from; i < pool.length; i++) { pick.push(pool[i]); go(i + 1); pick.pop(); }
  };
  go(0);
  return best;
}
export const bassNote = (pc: number, prev: number) => {
  let best = 36 + pc, bd = 99;
  for (let m = 33; m <= 46; m++) if (m % 12 === pc && Math.abs(m - prev) < bd) { bd = Math.abs(m - prev); best = m; }
  return best;
};
/** Melody notes between two pitches, leaving out any that rub against the chord actually sounding. */
export function ladder(c: Chord, lo: number, hi: number, pad: number[]): number[] {
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) {
    if (c.melody.includes(m % 12) && !pad.some(p => Math.abs(m - p) === 1 || Math.abs(m - p) === 13)) out.push(m);
  }
  return out;
}
export const euclid = (step: number, hits: number, len: number) => (step * hits) % len < hits;
