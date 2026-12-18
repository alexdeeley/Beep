/** Every tunable lives here, so new moods, ring shapes or ball types start as data. */
export const TAU = Math.PI * 2;
export const CFG = {
  ringCount: 3,
  ratio: 1.36,            // each ring is this much wider than the one inside it
  ballR: 0.05,            // 1.0 = radius of the outermost ring
  wall: 0.008,            // half thickness of a ring wall
  speed0: 0.62, speedGain: 1.25, speedTau: 34, speedTail: 0.006,
  gap0: 2.75, gapMin: 1.85, gapTau: 22,         // opening, in ball diameters
  fuse0: 26, fuseMin: 10, fuseTau: 20,          // seconds of light per ring
  maxOmega: 11,
  follow: [48, 22, 13],   // how tightly each slot follows the finger (1/s)
  coast: [0.9, 1.5, 2.2], // how long each slot keeps spinning (s)
};
export const SLOT = [1 / (CFG.ratio * CFG.ratio), 1 / CFG.ratio, 1];
export const PALETTE: [number, number, number][] = [
  [64, 170, 255], [160, 124, 255], [255, 84, 200], [235, 242, 255],
];
export const GOLD: [number, number, number] = [255, 204, 102];
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const wrap = (a: number) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
export const difficulty = (p: number) => ({
  speed: CFG.speed0 + CFG.speedGain * (1 - Math.exp(-p / CFG.speedTau)) + CFG.speedTail * p,
  gap: CFG.gapMin + (CFG.gap0 - CFG.gapMin) * Math.exp(-p / CFG.gapTau),
  fuse: CFG.fuseMin + (CFG.fuse0 - CFG.fuseMin) * Math.exp(-p / CFG.fuseTau),
});
export interface Settings {
  music: number; strikes: number; glow: number; trail: number; swipe: number;
  guide: boolean; haptics: boolean; reduced: boolean; single: boolean; clean: boolean; muted: boolean;
}
