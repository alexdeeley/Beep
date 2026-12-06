// Shared helpers: seeded randomness, periodic noise, colour maths, palettes.

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const uid = (p = '') => p + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 9);

// ---- deterministic RNG (mulberry32) ----
export function hash32(...xs) {
  let h = 0x811c9dc5;
  for (const x of xs) { h ^= (x | 0); h = Math.imul(h, 0x01000193); h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15; }
  return h >>> 0;
}
export function rng(seed) {
  let a = seed >>> 0;
  const f = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.range = (a, b) => a + f() * (b - a);
  f.int = (a, b) => Math.floor(a + f() * (b - a + 1));
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  f.gauss = () => { let u = 0, v = 0; while (!u) u = f(); while (!v) v = f(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); };
  f.disc = (r) => { const a = f() * TAU, d = Math.sqrt(f()) * r; return [Math.cos(a) * d, Math.sin(a) * d]; };
  return f;
}

// ---- value noise (optionally periodic for seamless tiles) ----
function lat(ix, iy, seed, px, py) {
  if (px) { ix = ((ix % px) + px) % px; } if (py) { iy = ((iy % py) + py) % py; }
  return hash32(ix, iy, seed) / 4294967296;
}
const fade = (t) => t * t * (3 - 2 * t);
export function vnoise(x, y, seed = 0, px = 0, py = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = fade(x - ix), fy = fade(y - iy);
  const a = lat(ix, iy, seed, px, py), b = lat(ix + 1, iy, seed, px, py), c = lat(ix, iy + 1, seed, px, py), d = lat(ix + 1, iy + 1, seed, px, py);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}
export function fbm(x, y, seed = 0, oct = 4, period = 0) {
  let s = 0, amp = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += amp * vnoise(x * f, y * f, seed + i * 101, period * f, period * f); n += amp; amp *= 0.5; f *= 2; }
  return s / n;
}

// ---- colour ----
export function hexToRgb(h) {
  h = String(h || '#000').replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (r, g, b) => '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0; if (d) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
  return [h, mx ? d / mx : 0, mx];
}
export function hsvToRgb(h, s, v) {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c; let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0]; else if (h < 120) [r, g, b] = [x, c, 0]; else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c]; else if (h < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
export function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2; let r, g, b;
  if (h < 60) [r, g, b] = [c, x, 0]; else if (h < 120) [r, g, b] = [x, c, 0]; else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c]; else if (h < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}
export function hexToHsl(hex) {
  let [r, g, b] = hexToRgb(hex).map(v => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
  return [h, s, l];
}
export function shade(hex, dl, ds = 0, dh = 0) { const [h, s, l] = hexToHsl(hex); return hslToHex(h + dh, s + ds, l + dl); }
export function mix(a, b, t) { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex(lerp(A[0], B[0], t), lerp(A[1], B[1], t), lerp(A[2], B[2], t)); }
export function rgba(hex, a) { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; }
export function lum(hex) { const [r, g, b] = hexToRgb(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }

/** Interpolate through a list of hex stops at t in [0,1]. */
export function rampColor(stops, t) {
  if (stops.length === 1) return stops[0];
  t = clamp(t, 0, 1) * (stops.length - 1); const i = Math.min(stops.length - 2, Math.floor(t));
  return mix(stops[i], stops[i + 1], t - i);
}
export function rampRgb(stops, t) { return hexToRgb(rampColor(stops, t)); }

// ---- curated palettes ----
export const PALETTES = {
  'Primary': ['#e10600', '#ffd400', '#0047ff', '#111111', '#ffffff'],
  'Pastels': ['#ffd1dc', '#ffe8b5', '#c9f2c7', '#bde0fe', '#d8c8ff', '#fff5e1'],
  'Neon': ['#ff2bd6', '#00f0ff', '#39ff14', '#fff200', '#ff6b00', '#7a00ff'],
  'Fluorescent': ['#ff48c4', '#2bd1fc', '#f3ea5f', '#c04df9', '#ff3f3f', '#00ff9f'],
  'Earth Tones': ['#5b3a29', '#8c5a3c', '#c08552', '#d9b38c', '#6b705c', '#a5a58d'],
  'Muted Vintage': ['#d6a77a', '#a3b18a', '#588157', '#c9ada7', '#9a8c98', '#4a4e69'],
  'Synthwave': ['#2b0f54', '#ab1f65', '#ff4f69', '#fff7f8', '#ff8142', '#ffda45'],
  'Vaporwave': ['#ff71ce', '#01cdfe', '#05ffa1', '#b967ff', '#fffb96', '#2d1b4e'],
  'Psychedelic': ['#ff006e', '#fb5607', '#ffbe0b', '#8338ec', '#3a86ff', '#06d6a0'],
  'Monochrome': ['#0d1b2a', '#1b263b', '#415a77', '#778da9', '#e0e1dd'],
  'Grayscale': ['#000000', '#333333', '#666666', '#999999', '#cccccc', '#ffffff'],
  'Warm': ['#9d0208', '#d00000', '#dc2f02', '#e85d04', '#f48c06', '#ffba08'],
  'Cool': ['#03045e', '#0077b6', '#00b4d8', '#90e0ef', '#caf0f8', '#6a4c93'],
  'Ocean': ['#012a4a', '#013a63', '#2a6f97', '#61a5c2', '#a9d6e5', '#e8f7f5'],
  'Forest': ['#081c15', '#1b4332', '#2d6a4f', '#52b788', '#95d5b2', '#d8f3dc'],
  'Sunset': ['#355070', '#6d597a', '#b56576', '#e56b6f', '#eaac8b', '#ffd6a5'],
  'Metallic': ['#b08d57', '#d4af37', '#c0c0c0', '#8c7853', '#b87333', '#e5e4e2'],
  'Candy': ['#ff99c8', '#fcf6bd', '#d0f4de', '#a9def9', '#e4c1f9', '#ff5d8f'],
  'Cyberpunk': ['#0b0c10', '#f706cf', '#00fff5', '#fcee0c', '#7700ff', '#ff2a6d'],
  'High Contrast': ['#000000', '#ffffff', '#ff0000', '#ffff00', '#0000ff', '#00ff00'],
  'Riso': ['#ff48b0', '#0078bf', '#ffe800', '#00a95c', '#ff6c2f', '#3d5588'],
  'Ink & Paper': ['#111111', '#2b2b2b', '#f4efe3', '#b8a88a', '#7c2d12'],
};

/** A coordinated random palette using a harmony rule. */
export function randomPalette(seed = Math.random() * 1e9) {
  const r = rng(seed | 0);
  const base = r() * 360;
  const rules = [[0, 30, 60, 180, 210], [0, 120, 240, 60, 300], [0, 150, 210, 30, 180], [0, 90, 180, 270, 45], [0, 20, 40, 200, 220], [0, 180, 15, 195, 90]];
  const rule = r.pick(rules);
  const sat = r.range(0.45, 0.95), out = [];
  const lights = [r.range(0.12, 0.25), r.range(0.4, 0.55), r.range(0.55, 0.68), r.range(0.68, 0.8), r.range(0.85, 0.95)];
  rule.forEach((dh, i) => out.push(hslToHex(base + dh + r.range(-8, 8), clamp(sat + r.range(-0.2, 0.15), 0.15, 1), lights[i % lights.length])));
  if (r() < 0.5) out.push(r() < 0.5 ? '#111111' : '#f5f1e8');
  return out.sort(() => r() - 0.5);
}

export const FRIENDLY_A = ['Velvet', 'Cobalt', 'Saffron', 'Quiet', 'Lunar', 'Amber', 'Moss', 'Indigo', 'Coral', 'Ochre', 'Misty', 'Bright', 'Gentle', 'Prism', 'Copper', 'Jade', 'Marble', 'Paper', 'Sable', 'Ivory'];
export const FRIENDLY_B = ['Heron', 'Otter', 'Fox', 'Moth', 'Wren', 'Lynx', 'Finch', 'Hare', 'Koi', 'Owl', 'Swift', 'Badger', 'Raven', 'Seal', 'Crane', 'Gecko', 'Lark', 'Puffin', 'Orca', 'Bee'];
export function friendlyName() { return FRIENDLY_A[Math.floor(Math.random() * 20)] + ' ' + FRIENDLY_B[Math.floor(Math.random() * 20)]; }

export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }
export const isTouch = () => matchMedia('(pointer: coarse)').matches;
