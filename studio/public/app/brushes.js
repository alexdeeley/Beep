// Stroke brushes. Every brush is deterministic: given an op (points + seed + settings) it
// draws exactly the same marks on every client, which is what lets us sync tiny operations
// instead of pixels. Dab brushes seed each dab by its index, so live strokes can be drawn
// incrementally and still match the final render exactly.
import { TAU, clamp, rng, hash32, vnoise, shade, makeCanvas, hexToRgb } from './util.js';
import { paintBase, strokeGradColor } from './paint.js';

// ---------------------------------------------------------------- helpers
const spriteCache = new Map();
/** Soft round dab sprite (r in device px, hardness 0..1). */
function sprite(color, r, hard) {
  const R = Math.max(1, Math.round(r)), key = color + R + '|' + Math.round(hard * 20);
  let s = spriteCache.get(key); if (s) return s;
  s = makeCanvas(R * 2 + 2, R * 2 + 2); const g = s.getContext('2d');
  const gr = g.createRadialGradient(R + 1, R + 1, 0, R + 1, R + 1, R);
  const [cr, cg, cb] = hexToRgb(color.startsWith('#') ? color : '#000000');
  const col = color.startsWith('#') ? (a) => `rgba(${cr},${cg},${cb},${a})` : (a) => color.replace('rgb(', 'rgba(').replace(')', `,${a})`);
  gr.addColorStop(0, col(1)); gr.addColorStop(clamp(hard, 0, 0.98), col(1)); gr.addColorStop(1, col(0));
  g.fillStyle = gr; g.fillRect(0, 0, s.width, s.height);
  spriteCache.set(key, s); if (spriteCache.size > 300) spriteCache.delete(spriteCache.keys().next().value);
  return s;
}
function drawSprite(ctx, color, x, y, r, hard, alpha = 1, env) {
  const sc = (env && env.scale) || 1;
  const s = sprite(color, r * sc, hard), R = r;
  ctx.globalAlpha = alpha; ctx.drawImage(s, x - R - 1 / sc, y - R - 1 / sc, (R * 2 + 2 / sc), (R * 2 + 2 / sc)); ctx.globalAlpha = 1;
}
export function tracePath(ctx, pts) {
  const n = pts.length / 3; ctx.beginPath();
  if (n === 0) return;
  ctx.moveTo(pts[0], pts[1]);
  if (n === 1) { ctx.lineTo(pts[0] + 0.01, pts[1]); return; }
  if (n === 2) { ctx.lineTo(pts[3], pts[4]); return; }
  for (let i = 1; i < n - 1; i++) {
    const x = pts[i * 3], y = pts[i * 3 + 1], nx = pts[i * 3 + 3], ny = pts[i * 3 + 4];
    ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
  }
  ctx.lineTo(pts[(n - 1) * 3], pts[(n - 1) * 3 + 1]);
}
/** Walk the polyline emitting dabs every `step` units. */
export function walk(pts, step) {
  const out = []; const n = pts.length / 3; if (!n) return out;
  step = Math.max(0.35, step);
  let i = 0, carry = 0, dist = 0;
  out.push({ x: pts[0], y: pts[1], p: pts[2], a: n > 1 ? Math.atan2(pts[4] - pts[1], pts[3] - pts[0]) : 0, i: i++, d: 0 });
  for (let k = 1; k < n; k++) {
    const x0 = pts[k * 3 - 3], y0 = pts[k * 3 - 2], p0 = pts[k * 3 - 1], x1 = pts[k * 3], y1 = pts[k * 3 + 1], p1 = pts[k * 3 + 2];
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy); if (L < 1e-6) continue;
    const a = Math.atan2(dy, dx); let t = step - carry;
    while (t <= L) { const f = t / L; out.push({ x: x0 + dx * f, y: y0 + dy * f, p: p0 + (p1 - p0) * f, a, i: i++, d: dist + t }); t += step; }
    carry = L - (t - step); dist += L;
  }
  return out;
}
function cumulative(pts) { const n = pts.length / 3, d = [0]; for (let k = 1; k < n; k++) d.push(d[k - 1] + Math.hypot(pts[k * 3] - pts[k * 3 - 3], pts[k * 3 + 1] - pts[k * 3 - 2])); return d; }
/** Resample a polyline into evenly spaced points with normals. */
function resample(pts, step) {
  const dabs = walk(pts, step); return dabs.map(d => ({ ...d, nx: -Math.sin(d.a), ny: Math.cos(d.a) }));
}
const pr = (op, p) => op.pr ? 0.25 + 0.75 * clamp(p, 0, 1) : 1;
function dabColor(op, d) {
  if (op._mask) return '#000000';
  const g = strokeGradColor(op.paint, ((d.d / (op.glen || 600)) % 2 + 2) % 2 > 1 ? 2 - ((d.d / (op.glen || 600)) % 2) : (d.d / (op.glen || 600)) % 2);
  return g || paintBase(op.paint);
}
const tone = (op, c, dl, r) => op._mask ? c : shade(c, dl * (op.jit ?? 0.5) * 2 * (r ? r() - 0.5 : 1));

// ---------------------------------------------------------------- brush definitions
// kind: 'dab' (incremental) | 'path' (redrawn whole) ; post: post-process (not incremental)
// tex: paint the stroke mask with a procedural texture ; self: brush supplies its own colours
export const BRUSHES = {};
function B(id, def) { BRUSHES[id] = { id, kind: 'dab', spacing: 0.25, size: 12, ...def }; }

// ---- basic
B('pencil', { name: 'Pencil', cat: 'basic', size: 3, spacing: 0.35, hard: 1, dab(ctx, op, d, r, env) {
  const R = op.size * pr(op, d.p) / 2 + 0.4, n = Math.ceil(2 + R * R * 0.9); ctx.fillStyle = dabColor(op, d);
  for (let k = 0; k < n; k++) { const [dx, dy] = r.disc(R); ctx.globalAlpha = 0.35 + r() * 0.6; const s = 0.6 + r() * 0.7; ctx.fillRect(d.x + dx - s / 2, d.y + dy - s / 2, s, s); }
  ctx.globalAlpha = 1; } });
B('pen', { name: 'Fine pen', cat: 'basic', kind: 'path', size: 2.5, path(ctx, op) {
  ctx.lineWidth = op.size; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = op._mask ? '#000' : op._style; tracePath(ctx, op.pts); ctx.stroke(); } });
B('marker', { name: 'Thick marker', cat: 'basic', kind: 'path', size: 22, path(ctx, op) {
  ctx.lineWidth = op.size; ctx.lineCap = 'square'; ctx.lineJoin = 'round'; ctx.strokeStyle = op._mask ? '#000' : op._style; tracePath(ctx, op.pts); ctx.stroke(); } });
B('ink', { name: 'Smooth ink', cat: 'basic', size: 10, spacing: 0.08, dab(ctx, op, d) {
  const R = Math.max(0.3, op.size / 2 * (0.2 + 0.8 * clamp(d.p, 0, 1))); ctx.fillStyle = dabColor(op, d); ctx.beginPath(); ctx.arc(d.x, d.y, R, 0, TAU); ctx.fill(); } });
B('paint', { name: 'Paintbrush', cat: 'basic', size: 24, spacing: 0.08, init(op) {
  const r = rng(op.seed ^ 0xbadb); const n = Math.round(10 + op.size * 0.8); op._br = [];
  for (let k = 0; k < Math.min(n, 60); k++) op._br.push({ o: r.range(-1, 1), w: r.range(0.04, 0.12), a: r.range(0.35, 0.95), dry: r() }); },
  dab(ctx, op, d, r, env) {
    const R = op.size / 2 * pr(op, d.p), nx = -Math.sin(d.a), ny = Math.cos(d.a), c = dabColor(op, d); ctx.fillStyle = c;
    const fade = clamp(d.d / (op.size * 60), 0, 0.85);
    for (const b of op._br) { const a = b.a * (1 - fade * b.dry); if (a < 0.05) continue; ctx.globalAlpha = a; ctx.beginPath(); ctx.arc(d.x + nx * b.o * R, d.y + ny * b.o * R, Math.max(0.4, b.w * R + 0.4), 0, TAU); ctx.fill(); }
    ctx.globalAlpha = 1; } });
B('soft', { name: 'Soft brush', cat: 'basic', size: 40, spacing: 0.12, hard: 0.1, dab(ctx, op, d, r, env) { drawSprite(ctx, dabColor(op, d), d.x, d.y, op.size / 2 * pr(op, d.p), op.hard ?? 0.1, 0.6, env); } });
B('hard', { name: 'Hard brush', cat: 'basic', size: 20, spacing: 0.1, hard: 1, dab(ctx, op, d) { ctx.fillStyle = dabColor(op, d); ctx.beginPath(); ctx.arc(d.x, d.y, op.size / 2 * pr(op, d.p), 0, TAU); ctx.fill(); } });
B('spray', { name: 'Spray paint', cat: 'basic', size: 40, spacing: 0.2, dab(ctx, op, d, r) {
  const R = op.size / 2 * pr(op, d.p), n = Math.round((op.dens ?? 0.5) * R * 1.4 + 3); ctx.fillStyle = dabColor(op, d);
  for (let k = 0; k < n; k++) { const g = Math.min(1, Math.abs(r.gauss()) / 2.2), a = r() * TAU, s = 0.6 + r() * 1.1; ctx.fillRect(d.x + Math.cos(a) * g * R, d.y + Math.sin(a) * g * R, s, s); } } });
B('air', { name: 'Airbrush', cat: 'basic', size: 70, spacing: 0.06, hard: 0, dab(ctx, op, d, r, env) { drawSprite(ctx, dabColor(op, d), d.x, d.y, op.size / 2 * pr(op, d.p), 0, 0.06 + (op.dens ?? 0.5) * 0.08, env); } });
B('eraser', { name: 'Eraser', cat: 'basic', size: 30, spacing: 0.1, hard: 0.9, erase: true, dab(ctx, op, d, r, env) {
  if ((op.hard ?? 0.9) > 0.95) { ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(d.x, d.y, op.size / 2 * pr(op, d.p), 0, TAU); ctx.fill(); }
  else drawSprite(ctx, '#000000', d.x, d.y, op.size / 2 * pr(op, d.p), op.hard ?? 0.9, 1, env); } });

// ---- pattern
B('patbrush', { name: 'Pattern brush', cat: 'pattern', kind: 'path', size: 70, path(ctx, op) {
  ctx.lineWidth = op.size; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = op._mask ? '#000' : op._style; tracePath(ctx, op.pts); ctx.stroke(); } });
B('patsoft', { name: 'Pattern airbrush', cat: 'pattern', size: 90, spacing: 0.1, dab(ctx, op, d, r, env) { drawSprite(ctx, '#000000', d.x, d.y, op.size / 2 * pr(op, d.p), 0.35, 0.35, env); }, forceMask: true });

// ---- textures (procedural)
const tdab = (id, name, extra) => B(id, { name, cat: 'texture', size: 60, spacing: 0.25, ...extra });
const softTex = (tex) => ({ tex, spacing: 0.12, dab(ctx, op, d, r, env) { drawSprite(ctx, '#000000', d.x, d.y, op.size / 2 * pr(op, d.p), op.hard ?? 0.35, 0.8, env); } });
tdab('grain', 'Grain', { dab(ctx, op, d, r) { const R = op.size / 2, n = Math.round(R * R * 0.22 * (op.dens ?? 0.5) + 6); ctx.fillStyle = dabColor(op, d);
  for (let k = 0; k < n; k++) { const x = r.gauss() * R / 2, y = r.gauss() * R / 2; if (x * x + y * y > R * R) continue; ctx.globalAlpha = r() * 0.7 * (op.intensity ?? 0.7) + 0.3; const s = 0.7 + r() * 1.1 * (op.scale ?? 1); ctx.fillRect(d.x + x, d.y + y, s, s); } ctx.globalAlpha = 1; } });
tdab('noise', 'Noise', softTex('noise'));
tdab('sand', 'Sand', { dab(ctx, op, d, r) { const R = op.size / 2, n = Math.round(R * 1.6 * (op.dens ?? 0.5) + 4), c = dabColor(op, d);
  for (let k = 0; k < n; k++) { const [x, y] = r.disc(R); ctx.fillStyle = tone(op, c, 0.25, r); const s = (0.6 + r() * 1.4) * (op.scale ?? 1); ctx.beginPath(); ctx.arc(d.x + x, d.y + y, s / 2, 0, TAU); ctx.fill(); } } });
tdab('concrete', 'Concrete', softTex('concrete'));
tdab('marble', 'Marble', softTex('marble'));
tdab('wood', 'Wood grain', softTex('wood'));
tdab('fabric', 'Fabric', softTex('fabric'));
tdab('paperfib', 'Paper fibres', { spacing: 0.3, dab(ctx, op, d, r) { const R = op.size / 2, c = dabColor(op, d); ctx.strokeStyle = c; ctx.lineWidth = 0.5 * (op.scale ?? 1) + 0.2;
  const n = Math.round(2 + (op.dens ?? 0.5) * 6); for (let k = 0; k < n; k++) { let [x, y] = r.disc(R); x += d.x; y += d.y; let a = r() * TAU; ctx.globalAlpha = 0.25 + r() * 0.5; ctx.beginPath(); ctx.moveTo(x, y);
    const L = R * r.range(0.3, 1.1); for (let s = 0; s < L; s += 2) { a += (r() - 0.5) * 0.5; x += Math.cos(a) * 2; y += Math.sin(a) * 2; ctx.lineTo(x, y); } ctx.stroke(); } ctx.globalAlpha = 1; } });
tdab('speckles', 'Speckles', { spacing: 0.4, dab(ctx, op, d, r) { const R = op.size / 2, n = Math.round(1 + (op.dens ?? 0.5) * 6), c = dabColor(op, d);
  for (let k = 0; k < n; k++) { const [x, y] = r.disc(R); ctx.fillStyle = tone(op, c, 0.2, r); ctx.beginPath(); ctx.arc(d.x + x, d.y + y, (0.6 + Math.pow(r(), 3) * R * 0.12) * (op.scale ?? 1), 0, TAU); ctx.fill(); } } });
tdab('splatter', 'Splatter', { spacing: 0.5, dab(ctx, op, d, r) { if (r() > 0.25 + (op.dens ?? 0.5) * 0.5) return; const R = op.size / 2, c = dabColor(op, d); ctx.fillStyle = c;
  const [ox, oy] = r.disc(R * 0.6), big = R * r.range(0.12, 0.38) * (op.scale ?? 1); ctx.beginPath(); ctx.arc(d.x + ox, d.y + oy, big, 0, TAU); ctx.fill();
  const m = r.int(3, 9); for (let k = 0; k < m; k++) { const a = r() * TAU, dist = big * r.range(1.2, 3.5), s = big * r.range(0.08, 0.35);
    ctx.save(); ctx.translate(d.x + ox + Math.cos(a) * dist, d.y + oy + Math.sin(a) * dist); ctx.rotate(a); ctx.beginPath(); ctx.ellipse(0, 0, s * r.range(1, 3), s, 0, 0, TAU); ctx.fill(); ctx.restore(); } } });
tdab('scratches', 'Scratches', { spacing: 0.3, dab(ctx, op, d, r) { if (r() > 0.2 + (op.dens ?? 0.5) * 0.6) return; const R = op.size / 2, c = dabColor(op, d); ctx.strokeStyle = c;
  const [x, y] = r.disc(R), a = d.a + (r() - 0.5) * TAU * (op.jit ?? 0.5) + (op.rot || 0) * Math.PI / 180, L = R * r.range(0.4, 2); ctx.lineWidth = r.range(0.4, 1.3) * (op.scale ?? 1); ctx.globalAlpha = r.range(0.35, 0.95);
  ctx.beginPath(); ctx.moveTo(d.x + x, d.y + y); ctx.quadraticCurveTo(d.x + x + Math.cos(a) * L / 2 + r.range(-2, 2), d.y + y + Math.sin(a) * L / 2 + r.range(-2, 2), d.x + x + Math.cos(a) * L, d.y + y + Math.sin(a) * L); ctx.stroke(); ctx.globalAlpha = 1; } });
tdab('dots', 'Dots', { size: 24, spacing: 1.1, dab(ctx, op, d, r) { ctx.fillStyle = dabColor(op, d); ctx.beginPath(); ctx.arc(d.x, d.y, op.size * 0.35 * (1 + (r() - 0.5) * (op.jit ?? 0.3)) * pr(op, d.p), 0, TAU); ctx.fill(); } });
tdab('hatch', 'Crosshatch', { spacing: 0.35, dab(ctx, op, d, r) { const R = op.size / 2, c = dabColor(op, d); ctx.strokeStyle = c; ctx.lineWidth = 0.7 * (op.scale ?? 1) + 0.2; ctx.globalAlpha = 0.75;
  const base = (op.rot || 0) * Math.PI / 180 + Math.PI / 4; const n = Math.round(1 + (op.dens ?? 0.5) * 3);
  for (let k = 0; k < n; k++) { const a = base + (d.i % 2 ? Math.PI / 2 : 0) + (r() - 0.5) * 0.2 * (op.jit ?? 0.5) * 2; const [x, y] = r.disc(R * 0.7), L = R * r.range(0.6, 1.2);
    ctx.beginPath(); ctx.moveTo(d.x + x - Math.cos(a) * L / 2, d.y + y - Math.sin(a) * L / 2); ctx.lineTo(d.x + x + Math.cos(a) * L / 2, d.y + y + Math.sin(a) * L / 2); ctx.stroke(); } ctx.globalAlpha = 1; } });
tdab('stipple', 'Stippling', { dab(ctx, op, d, r) { const R = op.size / 2, n = Math.round(R * 0.8 * (op.dens ?? 0.5) + 2); ctx.fillStyle = dabColor(op, d);
  for (let k = 0; k < n; k++) { const x = r.gauss() * R / 2.5, y = r.gauss() * R / 2.5; ctx.beginPath(); ctx.arc(d.x + x, d.y + y, (0.8 + r() * 0.6) * (op.scale ?? 1), 0, TAU); ctx.fill(); } } });
tdab('bubbles', 'Bubbles', { spacing: 0.45, dab(ctx, op, d, r) { if (r() > 0.3 + (op.dens ?? 0.5) * 0.6) return; const R = op.size / 2, c = dabColor(op, d), [x, y] = r.disc(R * 0.8), s = R * r.range(0.08, 0.45) * (op.scale ?? 1);
  ctx.strokeStyle = c; ctx.lineWidth = Math.max(0.5, s * 0.08); ctx.globalAlpha = 0.85; ctx.beginPath(); ctx.arc(d.x + x, d.y + y, s, 0, TAU); ctx.stroke();
  ctx.globalAlpha = 0.12; ctx.fillStyle = c; ctx.fill(); ctx.globalAlpha = 0.7; ctx.strokeStyle = op._mask ? '#000' : shade(c, 0.35); ctx.lineWidth = Math.max(0.5, s * 0.12);
  ctx.beginPath(); ctx.arc(d.x + x, d.y + y, s * 0.68, Math.PI * 1.1, Math.PI * 1.45); ctx.stroke(); ctx.globalAlpha = 1; } });
tdab('clouds', 'Clouds', { ...softTex('clouds'), spacing: 0.1 });
tdab('smoke', 'Smoke', { spacing: 0.35, size: 70, dab(ctx, op, d, r, env) { const R = op.size / 2, c = dabColor(op, d);
  drawSprite(ctx, c, d.x, d.y, R * 0.8, 0, 0.07, env); ctx.strokeStyle = c; const n = Math.round(1 + (op.dens ?? 0.5) * 3), sc = 0.012 / (op.scale ?? 1);
  for (let k = 0; k < n; k++) { let [x, y] = r.disc(R * 0.5); x += d.x; y += d.y; ctx.globalAlpha = r.range(0.12, 0.3); ctx.lineWidth = r.range(0.6, 2.4); ctx.beginPath(); ctx.moveTo(x, y);
    for (let s = 0; s < 26; s++) { const a = vnoise(x * sc, y * sc, op.seed & 1023) * TAU * 2 - Math.PI / 2; x += Math.cos(a) * R * 0.08; y += Math.sin(a) * R * 0.08 - R * 0.02; ctx.lineTo(x, y); } ctx.stroke(); }
  ctx.globalAlpha = 1; } });
tdab('cellular', 'Cellular texture', softTex('cellular'));
tdab('crystal', 'Crystalline', { spacing: 0.35, dab(ctx, op, d, r) { if (r() > 0.35 + (op.dens ?? 0.5) * 0.5) return; const R = op.size / 2, c = dabColor(op, d), [x, y] = r.disc(R * 0.7);
  const a = r() * TAU, L = R * r.range(0.3, 0.9) * (op.scale ?? 1), W = L * r.range(0.15, 0.45), n = r.int(3, 5);
  ctx.save(); ctx.translate(d.x + x, d.y + y); ctx.rotate(a); ctx.beginPath(); for (let k = 0; k < n; k++) { const t = k / n * TAU; ctx.lineTo(Math.cos(t) * L * (k % 2 ? 0.5 : 1), Math.sin(t) * W); } ctx.closePath();
  ctx.globalAlpha = r.range(0.45, 0.9); ctx.fillStyle = tone(op, c, 0.4, r); ctx.fill(); ctx.globalAlpha = 0.8; ctx.strokeStyle = op._mask ? '#000' : shade(c, 0.3); ctx.lineWidth = 0.6; ctx.stroke(); ctx.restore(); ctx.globalAlpha = 1; } });
tdab('metallic', 'Metallic grain', softTex('metallic'));
tdab('static', 'Static', { spacing: 0.3, dab(ctx, op, d, r) { const R = op.size / 2, n = Math.round(R * 1.5 * (op.dens ?? 0.5) + 4), c = dabColor(op, d), s = Math.max(1, Math.round(1.5 * (op.scale ?? 1)));
  for (let k = 0; k < n; k++) { const x = Math.round((d.x + r.range(-R, R)) / s) * s, y = Math.round((d.y + r.range(-R, R)) / s) * s; const v = r();
    ctx.fillStyle = op._mask ? '#000' : (v < 0.33 ? c : v < 0.66 ? shade(c, 0.35) : shade(c, -0.3)); ctx.globalAlpha = 0.5 + r() * 0.5; ctx.fillRect(x, y, s, s); } ctx.globalAlpha = 1; } });
tdab('halftone', 'Halftone', { kind: 'dab', spacing: 0.12, post: halftonePost, dab(ctx, op, d, r, env) { drawSprite(ctx, '#000000', d.x, d.y, op.size / 2 * pr(op, d.p), 0, 0.5, env); } });

function halftonePost(ctx, op, bb, env) {
  // Convert the soft mask on this canvas into world-aligned halftone dots.
  const m = ctx.getTransform(), W = ctx.canvas.width, H = ctx.canvas.height;
  const img = ctx.getImageData(0, 0, W, H).data;
  const cell = Math.max(3, 8 * (op.scale ?? 1)), ang = (op.rot || 45) * Math.PI / 180, ca = Math.cos(ang), sa = Math.sin(ang);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); ctx.restore();
  ctx.fillStyle = op._mask ? '#000' : dabColor(op, { d: 0 });
  // iterate rotated grid covering bb
  const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2, rad = Math.hypot(bb[2] - bb[0], bb[3] - bb[1]) / 2 + cell;
  const gx0 = Math.floor((cx * ca + cy * sa - rad) / cell), gx1 = Math.ceil((cx * ca + cy * sa + rad) / cell);
  const gy0 = Math.floor((-cx * sa + cy * ca - rad) / cell), gy1 = Math.ceil((-cx * sa + cy * ca + rad) / cell);
  for (let i = gx0; i <= gx1; i++) for (let j = gy0; j <= gy1; j++) {
    const u = (i + 0.5) * cell, v = (j + 0.5) * cell, x = u * ca - v * sa, y = u * sa + v * ca;
    if (x < bb[0] || x > bb[2] || y < bb[1] || y > bb[3]) continue;
    const px = Math.round(m.a * x + m.c * y + m.e), py = Math.round(m.b * x + m.d * y + m.f);
    if (px < 0 || py < 0 || px >= W || py >= H) continue;
    const a = img[(py * W + px) * 4 + 3] / 255; if (a < 0.03) continue;
    ctx.beginPath(); ctx.arc(x, y, Math.sqrt(a) * cell * 0.62, 0, TAU); ctx.fill();
  }
}

// ---- organic
const org = (id, name, extra) => B(id, { name, cat: 'organic', size: 20, ...extra });
org('ribbon', 'Flowing ribbon', { kind: 'path', size: 30, path(ctx, op) {
  const P = resample(op.pts, 2), c = op._mask ? '#000' : paintBase(op.paint), front = op._mask ? '#000' : c, back = op._mask ? '#000' : shade(c, -0.22), edge = op._mask ? '#000' : shade(c, 0.25);
  const base = (op.rot || 30) * Math.PI / 180, tw = (op.jit ?? 0.5) * 3;
  let prev = null;
  for (const p of P) {
    const ang = base + Math.sin(p.d / (op.size * 4)) * tw, hx = Math.cos(ang) * op.size / 2 * pr(op, p.p), hy = Math.sin(ang) * op.size / 2 * pr(op, p.p);
    const cur = [p.x - hx, p.y - hy, p.x + hx, p.y + hy, Math.cos(p.a) * hy - Math.sin(p.a) * hx];
    if (prev) { ctx.fillStyle = cur[4] > 0 ? front : back; ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(prev[2], prev[3]); ctx.lineTo(cur[2], cur[3]); ctx.lineTo(cur[0], cur[1]); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = edge; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(prev[2], prev[3]); ctx.lineTo(cur[2], cur[3]); ctx.stroke(); }
    prev = cur;
  } } });
org('liquid', 'Liquid line', { kind: 'path', size: 18, path(ctx, op) {
  const P = resample(op.pts, 1.5); if (!P.length) return; const c = op._mask ? '#000' : paintBase(op.paint); let w = op.size / 2;
  ctx.fillStyle = op._mask ? '#000' : op._style;
  const ws = P.map(p => (w = w * 0.85 + (op.size / 2) * (0.35 + 0.9 * clamp(p.p, 0, 1)) * 0.15));
  ctx.beginPath(); P.forEach((p, i) => ctx.lineTo(p.x + p.nx * ws[i], p.y + p.ny * ws[i])); for (let i = P.length - 1; i >= 0; i--) ctx.lineTo(P[i].x - P[i].nx * ws[i], P[i].y - P[i].ny * ws[i]); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.arc(P[0].x, P[0].y, ws[0], 0, TAU); ctx.arc(P.at(-1).x, P.at(-1).y, ws.at(-1), 0, TAU); ctx.fill();
  if (!op._mask) { ctx.strokeStyle = shade(c, 0.4); ctx.globalAlpha = 0.45; ctx.lineWidth = Math.max(0.6, op.size * 0.08); ctx.lineCap = 'round'; ctx.beginPath(); P.forEach((p, i) => ctx.lineTo(p.x - p.nx * ws[i] * 0.45, p.y - p.ny * ws[i] * 0.45)); ctx.stroke(); ctx.globalAlpha = 1; } } });
org('blobs', 'Organic blobs', { size: 40, spacing: 0.3, post: thresholdPost, dab(ctx, op, d, r, env) {
  const R = op.size / 2 * pr(op, d.p); const [x, y] = r.disc(R * (op.jit ?? 0.5)); drawSprite(ctx, '#000000', d.x + x, d.y + y, R * r.range(0.5, 1.25), 0, 1, env); } });
function thresholdPost(ctx, op) {
  const W = ctx.canvas.width, H = ctx.canvas.height, im = ctx.getImageData(0, 0, W, H), dd = im.data;
  for (let i = 3; i < dd.length; i += 4) { const a = dd[i]; dd[i] = a > 120 ? 255 : a > 100 ? (a - 100) * 12 : 0; dd[i - 1] = dd[i - 2] = dd[i - 3] = 0; }
  ctx.putImageData(im, 0, 0);
}
org('cells', 'Cellular structures', { size: 40, spacing: 0.7, dab(ctx, op, d, r) { const R = op.size / 2, c = dabColor(op, d), n = Math.round(1 + (op.dens ?? 0.5) * 4);
  for (let k = 0; k < n; k++) { const [x, y] = r.disc(R), s = R * r.range(0.15, 0.5); ctx.strokeStyle = c; ctx.lineWidth = Math.max(0.6, s * 0.12); ctx.beginPath(); ctx.arc(d.x + x, d.y + y, s, 0, TAU);
    ctx.globalAlpha = 0.14; ctx.fillStyle = c; ctx.fill(); ctx.globalAlpha = 0.9; ctx.stroke(); ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(d.x + x + s * r.range(-0.3, 0.3), d.y + y + s * r.range(-0.3, 0.3), s * 0.18, 0, TAU); ctx.fill(); } } });
function branch(ctx, x, y, a, L, w, depth, r, op) {
  if (depth <= 0 || L < 1.2) return;
  const bend = (r() - 0.5) * 0.6, x2 = x + Math.cos(a) * L, y2 = y + Math.sin(a) * L;
  ctx.lineWidth = Math.max(0.35, w); ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + Math.cos(a + bend) * L * 0.5, y + Math.sin(a + bend) * L * 0.5, x2, y2); ctx.stroke();
  const spread = 0.35 + (op.jit ?? 0.5) * 0.5, k = r() < 0.2 ? 3 : 2;
  for (let i = 0; i < k; i++) branch(ctx, x2, y2, a + (i - (k - 1) / 2) * spread + (r() - 0.5) * 0.3, L * r.range(0.6, 0.8), w * 0.68, depth - 1, r, op);
}
org('branch', 'Branching forms', { size: 16, spacing: 2.5, dab(ctx, op, d, r) { ctx.strokeStyle = dabColor(op, d); ctx.lineCap = 'round'; const side = d.i % 2 ? 1 : -1;
  branch(ctx, d.x, d.y, d.a + side * (Math.PI / 2 - r() * 0.8), op.size * r.range(1.5, 3.5) * (op.scale ?? 1), op.size * 0.14, 3 + Math.round((op.dens ?? 0.5) * 3), r, op); } });
org('veins', 'Veins', { size: 14, spacing: 1.6, dab(ctx, op, d, r) { const c = dabColor(op, d); ctx.strokeStyle = c; ctx.lineCap = 'round';
  if (d.i > 0) { ctx.lineWidth = op.size * 0.18; ctx.beginPath(); ctx.moveTo(d.x - Math.cos(d.a) * op.size * 1.6, d.y - Math.sin(d.a) * op.size * 1.6); ctx.lineTo(d.x, d.y); ctx.stroke(); }
  if (r() < 0.25 + (op.dens ?? 0.5) * 0.6) { let x = d.x, y = d.y, a = d.a + (r() < 0.5 ? 1 : -1) * r.range(0.5, 1.1), w = op.size * 0.1; const L = op.size * r.range(2, 6) * (op.scale ?? 1);
    for (let s = 0; s < L; s += 2) { ctx.lineWidth = Math.max(0.3, w * (1 - s / L)); ctx.beginPath(); ctx.moveTo(x, y); a += (r() - 0.5) * 0.35; x += Math.cos(a) * 2; y += Math.sin(a) * 2; ctx.lineTo(x, y); ctx.stroke();
      if (r() < 0.04) branch(ctx, x, y, a + (r() - 0.5) * 1.6, L * 0.25, w * 0.5, 2, r, op); } } } });
org('tendrils', 'Tendrils', { size: 14, spacing: 3, dab(ctx, op, d, r) { ctx.strokeStyle = dabColor(op, d); ctx.lineCap = 'round';
  let x = d.x, y = d.y, a = d.a + (d.i % 2 ? 1 : -1) * r.range(0.6, 1.4), k = 0, dir = r() < 0.5 ? 1 : -1; const L = op.size * r.range(4, 9) * (op.scale ?? 1), step = 1.5;
  for (let s = 0; s < L; s += step) { ctx.lineWidth = Math.max(0.3, op.size * 0.22 * (1 - s / L)); ctx.beginPath(); ctx.moveTo(x, y); k += 0.0025 * (1 + (op.jit ?? 0.5) * 2) * 40 / op.size; a += k * dir * step; x += Math.cos(a) * step; y += Math.sin(a) * step; ctx.lineTo(x, y); ctx.stroke(); } } });
org('waveform', 'Waveform', { kind: 'path', size: 30, path(ctx, op) { const P = resample(op.pts, 1.5), A = op.size / 2, f = 0.12 / (op.scale ?? 1) * 20 / Math.max(6, op.size) * 3;
  ctx.strokeStyle = op._mask ? '#000' : op._style; ctx.lineWidth = Math.max(0.6, op.size * 0.06); ctx.lineJoin = 'round'; const n = 1 + Math.round((op.dens ?? 0.5) * 3);
  for (let k = 0; k < n; k++) { ctx.beginPath(); for (const p of P) { const o = A * (Math.sin(p.d * f + k * 1.3) * 0.75 + Math.sin(p.d * f * 2.7 + k) * 0.25 * (op.jit ?? 0.5)) * pr(op, p.p); ctx.lineTo(p.x + p.nx * o, p.y + p.ny * o); } ctx.stroke(); } } });
org('fluid', 'Fluid lines', { kind: 'path', size: 36, path(ctx, op) { const P = resample(op.pts, 2), n = 3 + Math.round((op.dens ?? 0.5) * 9), sd = op.seed & 4095;
  ctx.strokeStyle = op._mask ? '#000' : op._style; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let k = 0; k < n; k++) { const off = (k / (n - 1 || 1) - 0.5) * 2; ctx.lineWidth = Math.max(0.5, op.size * 0.05 * (1 + (k % 3) * 0.4)); ctx.globalAlpha = 0.5 + 0.4 * ((k * 7) % 3) / 2; ctx.beginPath();
    for (const p of P) { const sw = (vnoise(p.d * 0.01 / (op.scale ?? 1), k * 3.1, sd) - 0.5) * 2 * (op.jit ?? 0.5); const o = (off + sw) * op.size / 2 * pr(op, p.p); ctx.lineTo(p.x + p.nx * o, p.y + p.ny * o); } ctx.stroke(); }
  ctx.globalAlpha = 1; } });
org('wobble', 'Random organic', { kind: 'path', size: 10, path(ctx, op) { const P = resample(op.pts, 2), sd = op.seed & 4095; ctx.strokeStyle = op._mask ? '#000' : op._style; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let k = 0; k < 3; k++) { ctx.lineWidth = Math.max(0.5, op.size * (0.35 - k * 0.1)); ctx.globalAlpha = 0.85 - k * 0.2; ctx.beginPath();
    for (const p of P) { const o = (vnoise(p.d * 0.02 / (op.scale ?? 1), k * 5.7, sd) - 0.5) * op.size * 3 * (op.jit ?? 0.5); ctx.lineTo(p.x + p.nx * o, p.y + p.ny * o); } ctx.stroke(); }
  ctx.globalAlpha = 1; } });

// ---- pixel art (cells on a world-aligned grid, no antialiasing)
const px = (id, name, extra) => B(id, { name, cat: 'pixel', size: 1, spacing: 0.2, pixel: true, ...extra });
function cellLine(x0, y0, x1, y1, fn) {
  let dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1, err = dx + dy;
  for (let guard = 0; guard < 20000; guard++) { fn(x0, y0); if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
}
const PIXPAT = { checker: (x, y) => (x + y) & 1, dither25: (x, y) => !(x & 1) && !(y & 1), dither75: (x, y) => (x & 1) || (y & 1), hlines: (x, y) => y & 1, vlines: (x, y) => x & 1, diag: (x, y) => ((x + y) % 3) === 0, bricks: (x, y) => (y % 2 === 0) || ((x + (y % 4 === 1 ? 0 : 2)) % 4 === 0) };
export const PIXEL_PATTERNS = Object.keys(PIXPAT);
function pixelPath(ctx, op, cellFn) {
  const g = op.px || 8, n = op.pts.length / 3, seen = new Set(), N = Math.max(1, Math.round(op.cells || 1)), h = Math.floor(N / 2);
  const put = (cx, cy) => { for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const X = cx - h + i, Y = cy - h + j, k = X + ',' + Y; if (!seen.has(k)) { seen.add(k); cellFn(X, Y, g); } } };
  let px0 = Math.floor(op.pts[0] / g), py0 = Math.floor(op.pts[1] / g); put(px0, py0);
  for (let k = 1; k < n; k++) { const X = Math.floor(op.pts[k * 3] / g), Y = Math.floor(op.pts[k * 3 + 1] / g); cellLine(px0, py0, X, Y, put); px0 = X; py0 = Y; }
}
px('px1', 'Single pixel', { kind: 'path', path(ctx, op) { ctx.fillStyle = op._mask ? '#000' : op._style; pixelPath(ctx, { ...op, cells: 1 }, (x, y, g) => ctx.fillRect(x * g, y * g, g, g)); } });
px('pxb', 'Pixel brush', { kind: 'path', path(ctx, op) { ctx.fillStyle = op._mask ? '#000' : op._style; pixelPath(ctx, op, (x, y, g) => ctx.fillRect(x * g, y * g, g, g)); } });
px('pxe', 'Pixel eraser', { kind: 'path', erase: true, path(ctx, op) { ctx.fillStyle = '#000'; pixelPath(ctx, op, (x, y, g) => ctx.fillRect(x * g, y * g, g, g)); } });
px('pxspray', 'Pixel spray', { kind: 'dab', spacing: 2.2, dab(ctx, op, d, r) { const g = op.px || 8, R = Math.max(1, op.cells || 3) * 1.5, n = Math.round(1 + (op.dens ?? 0.5) * R * 0.8); ctx.fillStyle = dabColor(op, d);
  for (let k = 0; k < n; k++) { const [dx, dy] = r.disc(R); ctx.fillRect((Math.floor(d.x / g) + Math.round(dx)) * g, (Math.floor(d.y / g) + Math.round(dy)) * g, g, g); } }, spacingAbs: true });
px('pxpat', 'Pixel pattern', { kind: 'path', self: true, path(ctx, op) { const fn = PIXPAT[op.ppat] || PIXPAT.checker, c1 = op._mask ? '#000' : paintBase(op.paint), c2 = op.c2;
  pixelPath(ctx, { ...op, cells: Math.max(2, op.cells || 4) }, (x, y, g) => { const on = fn(((x % 64) + 64) % 64, ((y % 64) + 64) % 64); if (on) { ctx.fillStyle = c1; ctx.fillRect(x * g, y * g, g, g); } else if (c2 && !op._mask) { ctx.fillStyle = c2; ctx.fillRect(x * g, y * g, g, g); } }); } });

// ---------------------------------------------------------------- render entry
/**
 * Draw a stroke op (without symmetry; engine applies symmetry transforms).
 * Returns the number of dabs emitted so incremental renders can resume.
 */
export function renderStroke(ctx, op, env, from = 0) {
  const b = BRUSHES[op.brush] || BRUSHES.hard;
  if (b.init && !op._br) b.init(op);
  if (b.kind === 'path') { b.path(ctx, op, env); return 0; }
  let step = b.spacingAbs ? (op.px || 8) * (b.spacing || 0.5) : op.size * (op.spacing ?? b.spacing);
  if (b.pixel) step = Math.max(1, step);
  const dabs = walk(op.pts, step);
  for (let k = from; k < dabs.length; k++) { const d = dabs[k]; b.dab(ctx, op, d, rng(hash32(op.seed | 0, d.i)), env); }
  return dabs.length;
}

/** Visual padding beyond the point bbox that a brush may paint. */
export function brushPad(op) {
  const b = BRUSHES[op.brush] || {}, s = op.size || 10;
  if (b.pixel) return (op.px || 8) * ((op.cells || 1) + 4);
  switch (op.brush) {
    case 'branch': return s * 10 * (op.scale ?? 1); case 'tendrils': return s * 9 * (op.scale ?? 1); case 'veins': return s * 9 * (op.scale ?? 1);
    case 'smoke': return s * 2; case 'splatter': return s * 2.2 * (op.scale ?? 1); case 'scratches': return s * 1.6 * (op.scale ?? 1); case 'fluid': case 'wobble': return s * 2.5;
    case 'crystal': return s * (op.scale ?? 1) + s; case 'halftone': return s + 16 * (op.scale ?? 1);
    default: return s * 0.75 + 4;
  }
}
