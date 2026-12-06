// Paints: solid colours, gradients, seamless pattern tiles, procedural texture tiles,
// and generator-backed paints. Everything is anchored in world coordinates so separate
// strokes join without seams.
import { TAU, clamp, rng, fbm, vnoise, hexToRgb, mix, shade, makeCanvas, rampRgb, hash32 } from './util.js';

const cache = new Map();
function cached(key, make) {
  if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
  const v = make(); cache.set(key, v);
  if (cache.size > 80) cache.delete(cache.keys().next().value);
  return v;
}

// ---------------------------------------------------------------- patterns
export const PATTERNS = [
  ['hstripes', 'Horizontal stripes'], ['vstripes', 'Vertical stripes'], ['dstripes', 'Diagonal stripes'], ['crosshatch', 'Crosshatch'],
  ['checker', 'Checkerboard'], ['dots', 'Polka dots'], ['concentric', 'Concentric circles'], ['squares', 'Repeating squares'],
  ['triangles', 'Repeating triangles'], ['hexagons', 'Hexagons'], ['honeycomb', 'Honeycomb'], ['waves', 'Waves'],
  ['zigzag', 'Zigzags'], ['spirals', 'Spirals'], ['grid', 'Grid'], ['blocks', 'Tumbling blocks'],
  ['truchet', 'Truchet tessellation'], ['organic', 'Organic repeat'], ['randgeo', 'Random geometric'], ['scales', 'Fish scales'],
];

/** Draw one seamless pattern tile. o: {name,u,f,c1,c2,density,seed}, res = pixel scale. */
export function patternTile(o, res = 1) {
  const key = 'P' + JSON.stringify(o) + res;
  return cached(key, () => {
    const u = Math.max(2, o.u), f = clamp(o.f, 0.04, 0.96), c1 = o.c1, c2 = o.c2;
    let w = u, h = u;
    const R = u / 2;
    switch (o.name) {
      case 'checker': w = h = u * 2; break;
      case 'concentric': w = h = u * 4; break;
      case 'spirals': w = h = u * 2; break;
      case 'hexagons': case 'honeycomb': w = 3 * R; h = Math.sqrt(3) * R; break;
      case 'blocks': w = Math.sqrt(3) * R; h = 3 * R; break;
      case 'organic': case 'randgeo': w = h = u * 4; break;
      case 'truchet': w = h = u * 4; break;
      case 'triangles': h = u * Math.sqrt(3) / 2; break;
      case 'scales': w = u; h = u / 2; break;
    }
    const cv = makeCanvas(w * res, h * res), g = cv.getContext('2d');
    g.scale(res, res);
    if (c2) { g.fillStyle = c2; g.fillRect(0, 0, w, h); }
    g.fillStyle = c1; g.strokeStyle = c1; g.lineCap = 'round'; g.lineJoin = 'round';
    const r = rng(o.seed || 1);
    const wrap = (fn) => { for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) { g.save(); g.translate(dx, dy); fn(); g.restore(); } };
    switch (o.name) {
      case 'hstripes': g.fillRect(0, 0, w, h * f); break;
      case 'vstripes': g.fillRect(0, 0, w * f, h); break;
      case 'dstripes': { g.lineWidth = u * f * 0.7071; g.lineCap = 'butt';
        for (const k of [-1, 0, 1]) { g.beginPath(); g.moveTo(k * u - u, u + u); g.lineTo(k * u + u * 2, -u); g.stroke(); } break; }
      case 'crosshatch': { g.lineWidth = Math.max(0.6, u * f * 0.25); g.lineCap = 'butt';
        for (const k of [-1, 0, 1]) { g.beginPath(); g.moveTo(k * u - u, -u); g.lineTo(k * u + 2 * u, 2 * u); g.moveTo(k * u - u, 2 * u); g.lineTo(k * u + 2 * u, -u); g.stroke(); } break; }
      case 'checker': g.fillRect(0, 0, u, u); g.fillRect(u, u, u, u); break;
      case 'dots': { const rr = u * f * 0.5; g.beginPath(); g.arc(u / 2, u / 2, rr, 0, TAU); g.fill();
        if ((o.density || 0.5) > 0.6) { for (const [x, y] of [[0, 0], [u, 0], [0, u], [u, u]]) { g.beginPath(); g.arc(x, y, rr * 0.55, 0, TAU); g.fill(); } } break; }
      case 'concentric': { const cx = w / 2, n = Math.max(2, Math.round(2 + (o.density || 0.5) * 6)), step = (w / 2) / n; g.lineWidth = step * f;
        for (let i = 1; i <= n; i++) { g.beginPath(); g.arc(cx, cx, i * step - step * f / 2, 0, TAU); g.stroke(); } break; }
      case 'squares': { const t = Math.max(0.8, u * f * 0.25), inset = u * (1 - f) * 0.3 + t / 2; g.lineWidth = t; g.strokeRect(inset, inset, u - inset * 2, u - inset * 2);
        if ((o.density || 0.5) > 0.5) { const i2 = inset + u * 0.18; if (u - i2 * 2 > 1) g.strokeRect(i2, i2, u - i2 * 2, u - i2 * 2); } break; }
      case 'triangles': { const gap = u * (1 - f) * 0.25; g.beginPath(); g.moveTo(gap, h - gap * 0.6); g.lineTo(u / 2, gap); g.lineTo(u - gap, h - gap * 0.6); g.closePath(); g.fill(); break; }
      case 'hexagons': case 'honeycomb': {
        const hex = (cx, cy, rad) => { g.beginPath(); for (let k = 0; k < 6; k++) { const a = k * TAU / 6; g.lineTo(cx + rad * Math.cos(a), cy + rad * Math.sin(a)); } g.closePath(); };
        const pts = [[0, 0], [w, 0], [0, h], [w, h], [1.5 * R, h / 2]];
        if (o.name === 'hexagons') { g.lineWidth = Math.max(0.8, R * f * 0.3); for (const [x, y] of pts) { hex(x, y, R); g.stroke(); } }
        else { for (const [x, y] of pts) { hex(x, y, R * (0.55 + f * 0.43)); g.fill(); } }
        break; }
      case 'waves': { g.lineWidth = Math.max(0.8, u * f * 0.35); g.beginPath();
        for (let x = 0; x <= w; x += w / 48) g.lineTo(x, h / 2 + Math.sin(x / w * TAU) * h * 0.25); g.stroke(); break; }
      case 'zigzag': { g.lineWidth = Math.max(0.8, u * f * 0.3); g.lineJoin = 'miter'; g.lineCap = 'butt';
        g.beginPath(); g.moveTo(-u / 2, h * 0.75); g.lineTo(0, h * 0.25); g.lineTo(u / 2, h * 0.75); g.lineTo(u, h * 0.25); g.lineTo(u * 1.5, h * 0.75); g.stroke(); break; }
      case 'spirals': { g.lineWidth = Math.max(0.8, u * f * 0.18); g.beginPath(); const turns = 2 + (o.density || 0.5) * 3, max = w * 0.46;
        for (let t = 0; t <= 1; t += 0.004) { const a = t * turns * TAU, rr = t * max; g.lineTo(w / 2 + Math.cos(a) * rr, h / 2 + Math.sin(a) * rr); } g.stroke(); break; }
      case 'grid': { const t = Math.max(0.6, u * f * 0.15); g.fillRect(0, 0, w, t); g.fillRect(0, 0, t, h); break; }
      case 'blocks': {
        const shades = [c1, c2 ? mix(c1, c2, 0.5) : shade(c1, 0.2), c2 ? shade(c1, -0.18) : shade(c1, -0.2)];
        const v = (cx, cy, deg) => [cx + R * Math.cos(deg * Math.PI / 180), cy + R * Math.sin(deg * Math.PI / 180)];
        const cube = (cx, cy) => {
          const faces = [[[cx, cy], v(cx, cy, 210), v(cx, cy, 270), v(cx, cy, 330)], [[cx, cy], v(cx, cy, 90), v(cx, cy, 150), v(cx, cy, 210)], [[cx, cy], v(cx, cy, 330), v(cx, cy, 30), v(cx, cy, 90)]];
          faces.forEach((fc, i) => { g.fillStyle = shades[i]; g.beginPath(); fc.forEach(p => g.lineTo(p[0], p[1])); g.closePath(); g.fill(); });
        };
        for (const [x, y] of [[0, 0], [w, 0], [w / 2, 1.5 * R], [0, 3 * R], [w, 3 * R], [w / 2, -1.5 * R], [w / 2, 4.5 * R]]) cube(x, y);
        break; }
      case 'truchet': { const n = 4, s = w / n; g.lineWidth = Math.max(0.8, s * f * 0.35);
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = i * s, y = j * s; g.beginPath();
          if (r() < 0.5) { g.arc(x, y, s / 2, 0, TAU / 4); g.moveTo(x + s, y + s / 2); g.arc(x + s, y + s, s / 2, -TAU / 4, -TAU / 2, true); }
          else { g.arc(x + s, y, s / 2, TAU / 4, TAU / 2); g.moveTo(x + s / 2, y + s); g.arc(x, y + s, s / 2, -TAU / 4, 0); }
          g.stroke(); } break; }
      case 'organic': { // periodic noise blobs
        const W = Math.round(w * res), H = Math.round(h * res), img = g.getImageData(0, 0, W, H), [R1, G1, B1] = hexToRgb(c1), P = 4;
        const th = 0.25 + f * 0.5;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const n = fbm(x / W * P, y / H * P, o.seed | 0, 3, P), i = (y * W + x) * 4;
          const a = clamp((n - (1 - th) * 0.9) * 14, 0, 1);
          if (a > 0) { img.data[i] = R1 * a + img.data[i] * (1 - a); img.data[i + 1] = G1 * a + img.data[i + 1] * (1 - a); img.data[i + 2] = B1 * a + img.data[i + 2] * (1 - a); img.data[i + 3] = Math.max(img.data[i + 3], a * 255); }
        }
        g.putImageData(img, 0, 0); break; }
      case 'randgeo': {
        const n = Math.round(6 + (o.density || 0.5) * 18);
        for (let k = 0; k < n; k++) {
          const x = r() * w, y = r() * h, s = u * r.range(0.25, 0.9) * (0.5 + f * 0.6), a = r() * TAU, type = r.int(0, 3), filled = r() < 0.6;
          wrap(() => { g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.lineWidth = Math.max(0.8, s * 0.12);
            if (type === 0) g.arc(0, 0, s / 2, 0, TAU); else if (type === 1) g.rect(-s / 2, -s / 2, s, s);
            else if (type === 2) { g.moveTo(0, -s / 2); g.lineTo(s / 2, s / 2); g.lineTo(-s / 2, s / 2); g.closePath(); }
            else { g.moveTo(-s / 2, 0); g.lineTo(s / 2, 0); }
            if (filled && type !== 3) g.fill(); else g.stroke(); g.restore(); });
        } break; }
      case 'scales': { g.lineWidth = Math.max(0.8, u * f * 0.15);
        for (const [x, y] of [[0, 0], [u, 0], [u / 2, h], [u / 2, -h], [0, 2 * h], [u, 2 * h]]) { g.beginPath(); g.arc(x, y, u / 2, 0, Math.PI); g.stroke(); }
        break; }
    }
    return { canvas: cv, w, h, res };
  });
}

// ---------------------------------------------------------------- textures
export const TEXTURES = [
  ['noise', 'Noise'], ['clouds', 'Clouds'], ['marble', 'Marble'], ['wood', 'Wood grain'], ['concrete', 'Concrete'], ['fabric', 'Fabric'],
  ['cellular', 'Cellular'], ['metallic', 'Metallic'], ['paper', 'Paper fibres'], ['crystal', 'Crystalline'], ['halftone', 'Halftone'], ['static', 'Static'],
];

/** Seamless procedural texture tile coloured c1 (alpha = texture), optional c2 background mix. */
export function textureTile(o, res = 1) {
  const key = 'T' + JSON.stringify(o) + res;
  return cached(key, () => {
    const S = Math.round(clamp(o.size || 256, 32, 512)), W = Math.round(S * Math.min(res, 2)), cv = makeCanvas(W, W), g = cv.getContext('2d');
    const img = g.createImageData(W, W), d = img.data, seed = o.seed | 0, [r1, g1, b1] = hexToRgb(o.c1), c2 = o.c2 ? hexToRgb(o.c2) : null;
    const k = clamp(o.intensity ?? 0.7, 0, 1);
    const P = 4 * Math.max(1, Math.round((o.detail || 1) * 2)) ; // noise lattice periods per tile
    let pts = null;
    if (o.name === 'cellular' || o.name === 'crystal') { const r = rng(seed); const n = o.name === 'crystal' ? 18 : 30; pts = []; for (let i = 0; i < n; i++) pts.push([r(), r(), r()]); }
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const u = x / W, v = y / W; let a = 0, tone = 0;
      switch (o.name) {
        case 'noise': a = fbm(u * P * 2, v * P * 2, seed, 4, P * 2); a = clamp((a - 0.5) * 2.4 + 0.5, 0, 1); break;
        case 'clouds': a = fbm(u * P, v * P, seed, 5, P); a = clamp((a - 0.38) * 2.6, 0, 1); a = a * a * (3 - 2 * a); break;
        case 'marble': { const n = fbm(u * P, v * P, seed, 5, P); const s = Math.sin((u * 2 + n * 3) * TAU); a = Math.pow(1 - Math.abs(s), 7) * 0.95 + n * 0.12; break; }
        case 'wood': { const n = fbm(u * P * 0.5, v * P * 4, seed, 4, P * 0.5) ; const ring = (v * 6 + n * 2.5) % 1; a = Math.pow(ring, 3) * 0.75 + vnoise(u * W * 0.08, v * 3, seed, W * 0.08, 3) * 0.2; break; }
        case 'concrete': { const n = fbm(u * P * 3, v * P * 3, seed, 5, P * 3); const pit = vnoise(u * 64, v * 64, seed + 7, 64, 64); a = (n - 0.3) * 0.9 + (pit > 0.86 ? 0.6 : 0); a = clamp(a, 0, 1); break; }
        case 'fabric': { const T = 16, cx = Math.floor(u * T), cy = Math.floor(v * T), fx = (u * T) % 1, fy = (v * T) % 1;
          const over = (cx + cy) & 1; const warp = Math.sin(fx * Math.PI), weft = Math.sin(fy * Math.PI);
          a = over ? 0.35 + weft * 0.55 : 0.35 + warp * 0.55; a *= 0.85 + vnoise(u * 128, v * 128, seed, 128, 128) * 0.3; break; }
        case 'cellular': case 'crystal': { let f1 = 9, f2 = 9, id = 0;
          for (let i = 0; i < pts.length; i++) for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) {
            const dx = pts[i][0] + ox - u, dy = pts[i][1] + oy - v, dd = Math.sqrt(dx * dx + dy * dy);
            if (dd < f1) { f2 = f1; f1 = dd; id = i; } else if (dd < f2) f2 = dd; }
          if (o.name === 'cellular') a = clamp(1 - (f2 - f1) * 18, 0, 1) * 0.95 + clamp(1 - f1 * 6, 0, 1) * 0.15;
          else { a = 0.35 + pts[id][2] * 0.6; tone = (pts[id][2] - 0.5) * 0.5; if (f2 - f1 < 0.006) { a = 1; tone = 0.35; } }
          break; }
        case 'metallic': { const n = fbm(u * 2, v * 64, seed, 4, 2) * 0.7 + vnoise(u * 4, v * 200, seed + 3, 4, 200) * 0.3;
          const sheen = 0.5 + 0.5 * Math.cos(v * TAU * 2); a = clamp(n * 0.8 + sheen * 0.25, 0, 1); tone = (sheen - 0.5) * 0.6; break; }
        case 'paper': { a = fbm(u * 32, v * 32, seed, 3, 32) * 0.35; break; }
        case 'halftone': { const T = 12, gx = (u * T) % 1 - 0.5, gy = (v * T) % 1 - 0.5; const val = fbm(u * 2, v * 2, seed, 3, 2); a = Math.sqrt(gx * gx + gy * gy) < val * 0.55 ? 1 : 0; break; }
        case 'static': { a = hash32(x, y, seed) / 4294967296; a = a > 0.5 ? a : 0; break; }
      }
      a = clamp(a * (0.3 + k * 1.1), 0, 1);
      const i = (y * W + x) * 4;
      let R = r1, G = g1, B = b1;
      if (tone) { const t = tone; R = clamp(R + 255 * t, 0, 255); G = clamp(G + 255 * t, 0, 255); B = clamp(B + 255 * t, 0, 255); }
      if (c2) { d[i] = c2[0] + (R - c2[0]) * a; d[i + 1] = c2[1] + (G - c2[1]) * a; d[i + 2] = c2[2] + (B - c2[2]) * a; d[i + 3] = 255; }
      else { d[i] = R; d[i + 1] = G; d[i + 2] = B; d[i + 3] = a * 255; }
    }
    g.putImageData(img, 0, 0);
    if (o.name === 'paper') { // overlay fibres, wrapped
      const r = rng(seed + 9); g.strokeStyle = `rgba(${r1},${g1},${b1},${0.25 + k * 0.4})`; g.lineWidth = Math.max(0.5, W / 400);
      for (let n = 0; n < 70; n++) { let x = r() * W, y = r() * W, a = r() * TAU; const len = r.range(8, 40) * W / 256;
        for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) { g.beginPath(); let px = x + ox, py = y + oy, aa = a; g.moveTo(px, py);
          for (let s = 0; s < len; s += 2) { aa += (r() - 0.5) * 0.3; px += Math.cos(aa) * 2; py += Math.sin(aa) * 2; g.lineTo(px, py); } g.stroke(); } }
    }
    return { canvas: cv, w: S, h: S, res: W / S };
  });
}

// ---------------------------------------------------------------- resolution
/**
 * Return a fillStyle for `paint` usable in world coordinates.
 * bb = [x0,y0,x1,y1] world bbox of the op; env.scale = device px per world unit.
 * env.genTile(paint, res) is injected by gens.js to avoid circular imports.
 */
export function paintStyle(ctx, paint, bb, env = {}) {
  if (!paint) return '#000';
  const res = Math.max(1, Math.min(4, env.scale || 1));
  switch (paint.k) {
    case 's': return paint.c;
    case 'g': {
      const st = paint.stops && paint.stops.length ? paint.stops : ['#000', '#fff'];
      const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2, w = bb[2] - bb[0], h = bb[3] - bb[1];
      let gr;
      if (paint.type === 'radial') gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) / 2 || 1);
      else if (paint.type === 'conic' && ctx.createConicGradient) gr = ctx.createConicGradient((paint.angle || 0) * Math.PI / 180, cx, cy);
      else { const a = (paint.angle || 0) * Math.PI / 180, L = (Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * h) / 2 || 1;
        gr = ctx.createLinearGradient(cx - Math.cos(a) * L, cy - Math.sin(a) * L, cx + Math.cos(a) * L, cy + Math.sin(a) * L); }
      const stops = paint.type === 'conic' ? [...st, st[0]] : st;
      stops.forEach((c, i) => gr.addColorStop(i / (stops.length - 1), c));
      return gr;
    }
    case 'p': case 't': case 'x': {
      let tile;
      if (paint.k === 'p') tile = patternTile({ name: paint.name, u: paint.scale || 24, f: paint.spacing ?? 0.5, c1: paint.c1, c2: paint.c2 || null, density: paint.density ?? 0.5, seed: paint.seed || 1 }, res);
      else if (paint.k === 't') tile = textureTile({ name: paint.name, size: 256, c1: paint.c1, c2: paint.c2 || null, intensity: paint.intensity ?? 0.7, detail: paint.detail ?? 0.5, seed: paint.seed || 1 }, res);
      else tile = env.genTile ? env.genTile(paint, res) : null;
      if (!tile) return paint.c1 || '#000';
      const pat = ctx.createPattern(tile.canvas, 'repeat');
      const sc = paint.k === 't' || paint.k === 'x' ? (paint.scale || 1) : 1;
      let m = new DOMMatrix();
      if (paint.anchor === 'local') m = m.translate(bb[0], bb[1]);
      m = m.rotate(paint.rot || 0).scale(sc / tile.res, sc / tile.res);
      pat.setTransform(m);
      return pat;
    }
  }
  return '#000';
}

/** Representative solid colour for a paint (used by dab brushes that need per-dab variation). */
export function paintBase(paint) {
  if (!paint) return '#000';
  if (paint.k === 's') return paint.c;
  if (paint.k === 'g') return (paint.stops || ['#000'])[0];
  return paint.c1 || (paint.pal && paint.pal[0]) || '#000';
}
export function strokeGradColor(paint, t) {
  return paint && paint.k === 'g' && paint.type === 'stroke' ? (() => { const [r, g, b] = rampRgb(paint.stops, t); return `rgb(${r | 0},${g | 0},${b | 0})`; })() : null;
}
