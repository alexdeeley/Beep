// Shape and geometric ops: lines, rectangles, circles, polygons, curves, lassos,
// plus geometric constructions (nested circles, spirals, recursive figures) and pixel shapes.
import { TAU, clamp } from './util.js';

export const SHAPES = {
  line: 'Line', rect: 'Rectangle', frect: 'Filled rectangle', circle: 'Circle', fcircle: 'Filled circle', ellipse: 'Ellipse',
  polygon: 'Polygon', star: 'Star', freeform: 'Freeform shape', curve: 'Curve',
  nested: 'Nested circles', spiral: 'Spiral', polyrep: 'Repeating polygons', recsq: 'Recursive squares', sierpinski: 'Sierpiński triangle',
  koch: 'Koch snowflake', rose: 'Rose curve', spiro: 'Spirograph', radial: 'Radial burst', fractree: 'Fractal tree',
  pxline: 'Pixel line', pxrect: 'Pixel rectangle', pxcircle: 'Pixel circle',
};
// How the shape is drawn with the pointer
export const SHAPE_INPUT = { line: 'drag', rect: 'drag', frect: 'drag', ellipse: 'drag', freeform: 'lasso', curve: 'click', pxline: 'drag', pxrect: 'drag' };
export const shapeInput = (k) => SHAPE_INPUT[k] || 'radius';

function poly(ctx, cx, cy, r, n, a0) { ctx.beginPath(); for (let k = 0; k < n; k++) { const a = a0 + k * TAU / n; ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } ctx.closePath(); }
function catmull(ctx, P, closed) {
  const n = P.length / 2; if (n < 2) return; ctx.moveTo(P[0], P[1]);
  const get = (i) => { if (closed) i = (i + n) % n; else i = clamp(i, 0, n - 1); return [P[i * 2], P[i * 2 + 1]]; };
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    ctx.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
  }
}
function sier(ctx, a, b, c, d) {
  if (d === 0) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.closePath(); return; }
  const m = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], ab = m(a, b), bc = m(b, c), ca = m(c, a);
  sier(ctx, a, ab, ca, d - 1); sier(ctx, ab, b, bc, d - 1); sier(ctx, ca, bc, c, d - 1);
}
function koch(pts, depth) {
  for (let d = 0; d < depth; d++) { const out = [];
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length], dx = (q[0] - p[0]) / 3, dy = (q[1] - p[1]) / 3;
      const a = [p[0] + dx, p[1] + dy], b = [p[0] + 2 * dx, p[1] + 2 * dy], peak = [a[0] + dx * 0.5 + dy * 0.866, a[1] + dy * 0.5 - dx * 0.866];
      out.push(p, a, peak, b); }
    pts = out; }
  return pts;
}
function tree(ctx, x, y, a, L, w, d, spread) { if (d === 0) return; const x2 = x + Math.cos(a) * L, y2 = y + Math.sin(a) * L; ctx.lineWidth = Math.max(0.4, w); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
  tree(ctx, x2, y2, a - spread, L * 0.72, w * 0.7, d - 1, spread); tree(ctx, x2, y2, a + spread, L * 0.72, w * 0.7, d - 1, spread); }

export function renderShape(ctx, op) {
  const P = op.pts, k = op.kind, style = op._mask ? '#000' : op._style, lw = op.size || 4;
  ctx.strokeStyle = style; ctx.fillStyle = style; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const x0 = P[0], y0 = P[1], x1 = P[2] ?? x0, y1 = P[3] ?? y0, R = Math.hypot(x1 - x0, y1 - y0), A = Math.atan2(y1 - y0, x1 - x0);
  const fill = !!op.fill, n = Math.max(1, Math.round(op.n || 6)), dash = op.dash ? [lw * 2, lw * 1.6] : [];
  ctx.setLineDash(dash);
  const done = () => { if (fill) ctx.fill(); else ctx.stroke(); };
  switch (k) {
    case 'line': ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); break;
    case 'rect': case 'frect': { ctx.beginPath(); ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); k === 'frect' || fill ? ctx.fill() : ctx.stroke(); break; }
    case 'circle': case 'fcircle': ctx.beginPath(); ctx.arc(x0, y0, R, 0, TAU); k === 'fcircle' || fill ? ctx.fill() : ctx.stroke(); break;
    case 'ellipse': ctx.beginPath(); ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, TAU); done(); break;
    case 'polygon': poly(ctx, x0, y0, R, Math.max(3, n), A); done(); break;
    case 'star': { const m = Math.max(3, n), ri = R * (op.inner ?? 0.45); ctx.beginPath(); for (let i = 0; i < m * 2; i++) { const a = A + i * Math.PI / m, r = i % 2 ? ri : R; ctx.lineTo(x0 + Math.cos(a) * r, y0 + Math.sin(a) * r); } ctx.closePath(); done(); break; }
    case 'freeform': { ctx.beginPath(); catmull(ctx, P, true); ctx.closePath(); fill || op.fill === undefined ? ctx.fill() : ctx.stroke(); break; }
    case 'curve': { ctx.beginPath(); catmull(ctx, P, !!op.closed); if (op.closed) ctx.closePath(); fill && op.closed ? ctx.fill() : ctx.stroke(); break; }
    case 'nested': { const m = Math.max(2, n); for (let i = 1; i <= m; i++) { ctx.beginPath(); ctx.arc(x0 + (op.drift || 0) * (i / m) * R * Math.cos(A), y0 + (op.drift || 0) * (i / m) * R * Math.sin(A), R * i / m, 0, TAU); ctx.stroke(); } break; }
    case 'spiral': { const turns = Math.max(1, op.turns || n); ctx.beginPath(); for (let t = 0; t <= 1; t += 1 / (turns * 90)) { const a = A + t * turns * TAU, r = R * (op.log ? Math.pow(t, 2) : t); ctx.lineTo(x0 + Math.cos(a) * r, y0 + Math.sin(a) * r); } ctx.stroke(); break; }
    case 'polyrep': { const m = Math.max(3, Math.round(op.sides || 6)), reps = Math.max(2, n * 2); for (let i = 0; i < reps; i++) { poly(ctx, x0, y0, R * (1 - i / reps), m, A + i * (op.twist ?? 0.12)); ctx.stroke(); } break; }
    case 'recsq': { let s = R * Math.SQRT2, a = A, f = op.twist ?? 0.16; const reps = Math.max(4, n * 3);
      for (let i = 0; i < reps; i++) { poly(ctx, x0, y0, s / Math.SQRT2, 4, a + Math.PI / 4); ctx.stroke(); const t = Math.tan(f) ; s = s / (Math.cos(f) + Math.sin(f)) ; a += f; if (s < 1) break; void t; } break; }
    case 'sierpinski': { const d = clamp(n, 1, 7), v = [0, 1, 2].map(i => [x0 + Math.cos(A + i * TAU / 3) * R, y0 + Math.sin(A + i * TAU / 3) * R]); ctx.beginPath(); sier(ctx, v[0], v[1], v[2], d); fill ? ctx.fill() : ctx.stroke(); break; }
    case 'koch': { const d = clamp(n, 0, 5), v = koch([0, 1, 2].map(i => [x0 + Math.cos(A + i * TAU / 3) * R, y0 + Math.sin(A + i * TAU / 3) * R]), d); ctx.beginPath(); v.forEach(p => ctx.lineTo(p[0], p[1])); ctx.closePath(); done(); break; }
    case 'rose': { const kk = Math.max(1, n) / (op.denom || 1); ctx.beginPath(); for (let t = 0; t <= TAU * (op.denom || 1); t += 0.01) { const r = R * Math.cos(kk * t); ctx.lineTo(x0 + Math.cos(t + A) * r, y0 + Math.sin(t + A) * r); } ctx.closePath(); done(); break; }
    case 'spiro': { const Rr = 1, r = (op.ratio ?? 0.37), d = (op.pen ?? 0.8) * r, s = R / (Rr - r + d) ; ctx.beginPath();
      const turns = Math.max(3, n * 3); for (let t = 0; t <= TAU * turns; t += 0.02) { const X = (Rr - r) * Math.cos(t) + d * Math.cos((Rr - r) / r * t), Y = (Rr - r) * Math.sin(t) - d * Math.sin((Rr - r) / r * t);
        const ca = Math.cos(A), sa = Math.sin(A); ctx.lineTo(x0 + (X * ca - Y * sa) * s, y0 + (X * sa + Y * ca) * s); } ctx.stroke(); break; }
    case 'radial': { const m = Math.max(3, n * 4); ctx.beginPath(); for (let i = 0; i < m; i++) { const a = A + i * TAU / m; ctx.moveTo(x0 + Math.cos(a) * R * (op.inner ?? 0.2), y0 + Math.sin(a) * R * (op.inner ?? 0.2)); ctx.lineTo(x0 + Math.cos(a) * R, y0 + Math.sin(a) * R); } ctx.stroke(); break; }
    case 'fractree': tree(ctx, x0, y0, A, R * 0.35, lw, clamp(n + 3, 3, 12), op.spread ?? 0.45); break;
    case 'pxline': case 'pxrect': case 'pxcircle': pixelShape(ctx, op, style); break;
  }
  ctx.setLineDash([]);
}

function pixelShape(ctx, op, style) {
  const g = op.px || 8, P = op.pts; ctx.fillStyle = style;
  const cx0 = Math.floor(P[0] / g), cy0 = Math.floor(P[1] / g), cx1 = Math.floor((P[2] ?? P[0]) / g), cy1 = Math.floor((P[3] ?? P[1]) / g);
  const put = (x, y) => ctx.fillRect(x * g, y * g, g, g);
  if (op.kind === 'pxline') { let x0 = cx0, y0 = cy0; const dx = Math.abs(cx1 - x0), dy = -Math.abs(cy1 - y0), sx = x0 < cx1 ? 1 : -1, sy = y0 < cy1 ? 1 : -1; let err = dx + dy;
    for (let i = 0; i < 20000; i++) { put(x0, y0); if (x0 === cx1 && y0 === cy1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } } }
  else if (op.kind === 'pxrect') { const a = Math.min(cx0, cx1), b = Math.max(cx0, cx1), c = Math.min(cy0, cy1), d = Math.max(cy0, cy1);
    if (op.fill) ctx.fillRect(a * g, c * g, (b - a + 1) * g, (d - c + 1) * g); else { for (let x = a; x <= b; x++) { put(x, c); put(x, d); } for (let y = c; y <= d; y++) { put(a, y); put(b, y); } } }
  else { const r = Math.round(Math.hypot(cx1 - cx0, cy1 - cy0)); let x = r, y = 0, err = 1 - r;
    const span = (y0, xa, xb) => ctx.fillRect(xa * g, y0 * g, (xb - xa + 1) * g, g);
    while (x >= y) {
      if (op.fill) { span(cy0 + y, cx0 - x, cx0 + x); span(cy0 - y, cx0 - x, cx0 + x); span(cy0 + x, cx0 - y, cx0 + y); span(cy0 - x, cx0 - y, cx0 + y); }
      else for (const [a, b] of [[x, y], [y, x], [-y, x], [-x, y], [-x, -y], [-y, -x], [y, -x], [x, -y]]) put(cx0 + a, cy0 + b);
      y++; if (err < 0) err += 2 * y + 1; else { x--; err += 2 * (y - x) + 1; } } }
}

export function shapeBBox(op) {
  const P = op.pts, k = op.kind; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  if (shapeInput(k) === 'radius') { const R = Math.hypot((P[2] ?? P[0]) - P[0], (P[3] ?? P[1]) - P[1]) * (k === 'koch' ? 1.2 : 1); x0 = P[0] - R; x1 = P[0] + R; y0 = P[1] - R; y1 = P[1] + R;
    if (k === 'fractree') { x0 -= R * 1.2; x1 += R * 1.2; y0 -= R * 1.2; y1 += R * 1.2; } if (k === 'nested') { x0 -= R; x1 += R; y0 -= R; y1 += R; } }
  else for (let i = 0; i < P.length; i += 2) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); y0 = Math.min(y0, P[i + 1]); y1 = Math.max(y1, P[i + 1]); }
  const pad = (op.size || 4) + (k.startsWith('px') ? (op.px || 8) * 2 : 4) + (k === 'curve' ? 60 : 0);
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}
