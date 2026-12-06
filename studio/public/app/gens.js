// Creative generators: deterministic artistic instruments that fill a rectangle.
// They can be placed on the canvas, or turned into a repeating paint for brushes and fills.
import { TAU, clamp, rng, fbm, vnoise, rampRgb, shade, makeCanvas, mix } from './util.js';

export const GENS = [
  ['pattern', 'Pattern generator'], ['noise', 'Noise'], ['mandala', 'Mandala'], ['fractal', 'Fractal'], ['marble', 'Marble'],
  ['cellular', 'Cellular / Voronoi'], ['gradient', 'Gradient field'], ['topo', 'Topographic'], ['halftone', 'Halftone'], ['kaleido', 'Kaleidoscope'],
  ['truchet', 'Truchet weave'], ['flow', 'Flow field'],
];
export const GEN_OPTIONS = {
  noise: { type: ['mono', 'colour', 'fine', 'ridged'] },
  fractal: { type: ['tree', 'sierpinski', 'circles', 'dragon', 'squares'] },
  halftone: { type: ['noise', 'radial', 'canvas'] },
  pattern: { type: ['grid', 'diamonds', 'arches', 'confetti'] },
};

// per-pixel helper: evaluate fn(u,v,x,y)->[r,g,b,a] on a reduced grid, then scale up smoothly
function pixelField(ctx, rect, maxPx, fn) {
  const [x0, y0, x1, y1] = rect, W = x1 - x0, H = y1 - y0, k = Math.min(1, Math.sqrt(maxPx / (W * H)));
  const w = Math.max(2, Math.round(W * k)), h = Math.max(2, Math.round(H * k)), cv = makeCanvas(w, h), g = cv.getContext('2d'), im = g.createImageData(w, h), d = im.data;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const u = i / (w - 1), v = j / (h - 1), c = fn(u, v, x0 + u * W, y0 + v * H), o = (j * w + i) * 4; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = c[3] ?? 255; }
  g.putImageData(im, 0, 0); ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(cv, x0, y0, W, H); ctx.restore();
}

/** Render generator op into ctx (world coordinates). */
export function renderGen(ctx, op) {
  const R = op.bb, [x0, y0, x1, y1] = R, W = x1 - x0, H = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const p = op.params || {}, pal = op.pal && op.pal.length ? op.pal : ['#111111', '#ff3d8b', '#2f6bff', '#ffe14d', '#f6f4ef'];
  const r = rng(op.seed | 0), rand = p.rand ?? 0.5, cx2 = p.complex ?? 0.5, sc = p.scale ?? 1, dens = p.dens ?? 0.5;
  const sd = op.seed & 0xffff, maxPx = op._hq ? 2.2e6 : 9e5;
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, W, H); ctx.clip();
  switch (op.kind) {
    case 'noise': {
      const f = 6 / (sc * 300), oct = 2 + Math.round(cx2 * 5), type = p.type || 'mono';
      pixelField(ctx, R, maxPx, (u, v, X, Y) => {
        let n = fbm(X * f * (type === 'fine' ? 4 : 1), Y * f * (type === 'fine' ? 4 : 1), sd, oct);
        if (type === 'ridged') n = 1 - Math.abs(n * 2 - 1);
        n = clamp((n - 0.5) * (1 + rand * 3) + 0.5, 0, 1);
        if (type === 'colour') return rampRgb(pal, n);
        const c = rampRgb([pal[0], pal[pal.length - 1]], n); return [c[0], c[1], c[2], 255 * clamp(0.25 + dens, 0, 1)];
      }); break; }
    case 'marble': {
      const f = 3 / (sc * 300), oct = 3 + Math.round(cx2 * 4);
      pixelField(ctx, R, maxPx, (u, v, X, Y) => { const n = fbm(X * f, Y * f, sd, oct), m = fbm(X * f * 2 + 9, Y * f * 2, sd + 3, 3);
        const t = 0.5 + 0.5 * Math.sin((X * f * 2 + n * (4 + rand * 10) + m * 2) * Math.PI); return rampRgb(pal, Math.pow(t, 0.8 + dens)); }); break; }
    case 'gradient': {
      const n = 3 + Math.round(cx2 * 5), blobs = []; for (let i = 0; i < n; i++) blobs.push([r(), r(), pal[i % pal.length], r.range(0.25, 0.8)]);
      pixelField(ctx, R, Math.min(maxPx, 2.5e5), (u, v) => { let sw = 0, acc = [0, 0, 0];
        for (const [bx, by, c, rr] of blobs) { const dd = (u - bx) ** 2 + (v - by) ** 2, w = 1 / Math.pow(dd + 0.002, 1 + rand); const q = rampRgb([c], 0); acc[0] += q[0] * w; acc[1] += q[1] * w; acc[2] += q[2] * w; sw += w; void rr; }
        const wob = (vnoise(u * 3, v * 3, sd) - 0.5) * 30 * dens; return [acc[0] / sw + wob, acc[1] / sw + wob, acc[2] / sw + wob, 255]; }); break; }
    case 'cellular': {
      const n = Math.round(12 + cx2 * 160 * (W * H) / (800 * 800) / sc), pts = [];
      for (let i = 0; i < n; i++) pts.push([x0 + r() * W, y0 + r() * H, pal[r.int(0, pal.length - 1)]]);
      // grid accelerate
      const cell = Math.max(20, Math.sqrt(W * H / n) * 1.2), grid = new Map(); for (const q of pts) { const k = Math.floor(q[0] / cell) + ',' + Math.floor(q[1] / cell); (grid.get(k) || grid.set(k, []).get(k)).push(q); }
      const edgeC = shade(pal[0], -0.3);
      pixelField(ctx, R, maxPx, (u, v, X, Y) => { let f1 = 1e9, f2 = 1e9, best = pts[0]; const gx = Math.floor(X / cell), gy = Math.floor(Y / cell);
        for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const L = grid.get((gx + a) + ',' + (gy + b)); if (!L) continue;
          for (const q of L) { const dd = Math.hypot(q[0] - X, q[1] - Y); if (dd < f1) { f2 = f1; f1 = dd; best = q; } else if (dd < f2) f2 = dd; } }
        const edge = (f2 - f1) < (2 + dens * 6) * sc; const c = rampRgb([best[2]], 0); const sh = 1 - rand * 0.5 * clamp(f1 / cell, 0, 1);
        return edge ? rampRgb([edgeC], 0) : [c[0] * sh, c[1] * sh, c[2] * sh, 255]; }); break; }
    case 'topo': {
      const f = 2.5 / (sc * 300), levels = 6 + Math.round(cx2 * 22), gw = Math.max(40, Math.round(W / (4 + 4 * (1 - dens)))), gh = Math.max(40, Math.round(gw * H / W));
      const field = new Float32Array((gw + 1) * (gh + 1));
      for (let j = 0; j <= gh; j++) for (let i = 0; i <= gw; i++) { const X = x0 + i / gw * W, Y = y0 + j / gh * H; field[j * (gw + 1) + i] = fbm(X * f, Y * f, sd, 3 + Math.round(rand * 3)); }
      ctx.lineWidth = Math.max(0.6, 1.2 * sc); ctx.lineJoin = 'round';
      if (op.fillBg) { ctx.fillStyle = pal[pal.length - 1]; ctx.fillRect(x0, y0, W, H); }
      for (let L = 1; L < levels; L++) {
        const iso = L / levels; ctx.strokeStyle = pal[L % Math.max(1, pal.length - (op.fillBg ? 1 : 0))]; ctx.lineWidth = (L % 5 === 0 ? 2 : 1) * Math.max(0.6, sc);
        ctx.beginPath();
        for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
          const a = field[j * (gw + 1) + i], b = field[j * (gw + 1) + i + 1], c = field[(j + 1) * (gw + 1) + i + 1], d = field[(j + 1) * (gw + 1) + i];
          const idx = (a > iso ? 8 : 0) | (b > iso ? 4 : 0) | (c > iso ? 2 : 0) | (d > iso ? 1 : 0); if (idx === 0 || idx === 15) continue;
          const X = x0 + i / gw * W, Y = y0 + j / gh * H, sx = W / gw, sy = H / gh;
          const t = (p, q) => (iso - p) / (q - p || 1e-6);
          const top = [X + sx * t(a, b), Y], right = [X + sx, Y + sy * t(b, c)], bot = [X + sx * t(d, c), Y + sy], left = [X, Y + sy * t(a, d)];
          const seg = (P, Q) => { ctx.moveTo(P[0], P[1]); ctx.lineTo(Q[0], Q[1]); };
          switch (idx) { case 1: case 14: seg(left, bot); break; case 2: case 13: seg(bot, right); break; case 3: case 12: seg(left, right); break; case 4: case 11: seg(top, right); break;
            case 5: seg(left, top); seg(bot, right); break; case 6: case 9: seg(top, bot); break; case 7: case 8: seg(left, top); break; case 10: seg(top, right); seg(left, bot); break; }
        }
        ctx.stroke();
      } break; }
    case 'halftone': {
      const cell = Math.max(4, 14 * sc * (1.4 - dens)), ang = (p.angle ?? 30) * Math.PI / 180, ca = Math.cos(ang), sa = Math.sin(ang), type = p.type || 'noise';
      const rad = Math.hypot(W, H) / 2 + cell, f = 2 / (300), hd = op.hd;
      const sample = (X, Y) => {
        if (hd && type === 'canvas') { const i = clamp(Math.floor((X - x0) / W * hd.w), 0, hd.w - 1), j = clamp(Math.floor((Y - y0) / H * hd.h), 0, hd.h - 1); return 1 - hd.b[j * hd.w + i] / 255; }
        if (type === 'radial') return clamp(1 - Math.hypot(X - cx, Y - cy) / (Math.min(W, H) / 2), 0, 1) * (0.8 + rand * 0.4);
        return clamp((fbm(X * f / sc, Y * f / sc, sd, 4) - 0.5) * (1.5 + rand * 3) + 0.5, 0, 1);
      };
      if (hd && !hd.b && hd.d) { const s = atob(hd.d); hd.b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) hd.b[i] = s.charCodeAt(i); }
      const cols = cx2 > 0.6 ? pal.slice(0, 3) : [pal[0]];
      cols.forEach((c, ci) => {
        ctx.fillStyle = c; const a2 = ang + ci * 0.26, c2 = Math.cos(a2), s2 = Math.sin(a2);
        for (let i = Math.floor(-rad / cell); i <= Math.ceil(rad / cell); i++) for (let j = Math.floor(-rad / cell); j <= Math.ceil(rad / cell); j++) {
          const u = i * cell, v = j * cell, X = cx + u * c2 - v * s2, Y = cy + u * s2 + v * c2; if (X < x0 - cell || X > x1 + cell || Y < y0 - cell || Y > y1 + cell) continue;
          const val = sample(X, Y) * (cols.length > 1 ? (0.6 + 0.4 * Math.sin(ci * 2 + X * 0.003)) : 1); if (val < 0.02) continue;
          ctx.beginPath(); ctx.arc(X, Y, Math.sqrt(val) * cell * 0.6, 0, TAU); ctx.fill(); }
      }); void ca; void sa; break; }
    case 'mandala': {
      const n = Math.max(4, Math.round(p.sym || (6 + Math.round(cx2 * 14)))), layers = 3 + Math.round(cx2 * 7), Rm = Math.min(W, H) / 2 * 0.96;
      ctx.translate(cx, cy); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (let L = layers; L >= 1; L--) {
        const rr = Rm * L / layers, inner = Rm * (L - 1) / layers, c = pal[(L + r.int(0, 2)) % pal.length], c2 = pal[(L + 2) % pal.length], type = r.int(0, 5), filled = r() < 0.5 + dens * 0.4;
        ctx.fillStyle = c; ctx.strokeStyle = c2; ctx.lineWidth = Math.max(0.7, rr * 0.012 * sc);
        for (let k = 0; k < n; k++) { ctx.save(); ctx.rotate(k * TAU / n + (L % 2 ? Math.PI / n : 0)); ctx.beginPath();
          const mid = (rr + inner) / 2, hw = (rr - inner) / 2, wid = Math.PI * rr / n * (0.6 + rand * 0.5);
          if (type === 0) { ctx.moveTo(inner, 0); ctx.quadraticCurveTo(mid, wid, rr, 0); ctx.quadraticCurveTo(mid, -wid, inner, 0); }
          else if (type === 1) ctx.arc(mid, 0, Math.min(hw, wid * 0.6), 0, TAU);
          else if (type === 2) { ctx.moveTo(inner, -wid * 0.5); ctx.lineTo(rr, 0); ctx.lineTo(inner, wid * 0.5); ctx.closePath(); }
          else if (type === 3) { ctx.arc(inner, 0, hw * 1.6, -0.7, 0.7); }
          else if (type === 4) { ctx.rect(mid - hw * 0.6, -wid * 0.3, hw * 1.2, wid * 0.6); }
          else { ctx.moveTo(inner, 0); ctx.lineTo(rr, 0); ctx.moveTo(mid, -wid * 0.4); ctx.lineTo(mid, wid * 0.4); }
          if (filled && type !== 3 && type !== 5) ctx.fill(); ctx.stroke(); ctx.restore(); }
        if (r() < 0.6) { ctx.beginPath(); ctx.arc(0, 0, inner, 0, TAU); ctx.stroke(); }
      }
      ctx.fillStyle = pal[0]; ctx.beginPath(); ctx.arc(0, 0, Rm / layers * 0.5, 0, TAU); ctx.fill(); break; }
    case 'kaleido': {
      const n = Math.max(3, Math.round(p.sym || (5 + Math.round(cx2 * 9)))), Rm = Math.min(W, H) / 2, m = 8 + Math.round(dens * 30), shapes = [];
      for (let i = 0; i < m; i++) shapes.push({ x: r() * Rm, y: r() * Rm * Math.tan(Math.PI / n), s: r.range(0.03, 0.18) * Rm * sc, a: r() * TAU, t: r.int(0, 3), c: pal[r.int(0, pal.length - 1)], f: r() < 0.7 });
      ctx.translate(cx, cy);
      for (let k = 0; k < n; k++) for (const mirror of [1, -1]) { ctx.save(); ctx.rotate(k * TAU / n); ctx.scale(1, mirror);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, Rm, 0, Math.PI / n); ctx.closePath(); ctx.clip();
        for (const q of shapes) { ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.a); ctx.fillStyle = q.c; ctx.strokeStyle = q.c; ctx.lineWidth = Math.max(0.8, q.s * 0.1); ctx.beginPath();
          if (q.t === 0) ctx.arc(0, 0, q.s, 0, TAU); else if (q.t === 1) ctx.rect(-q.s, -q.s / 2, q.s * 2, q.s); else if (q.t === 2) { ctx.moveTo(0, -q.s); ctx.lineTo(q.s, q.s); ctx.lineTo(-q.s, q.s); ctx.closePath(); } else { ctx.moveTo(-q.s * 2, 0); ctx.lineTo(q.s * 2, 0); }
          q.f && q.t !== 3 ? ctx.fill() : ctx.stroke(); ctx.restore(); }
        ctx.restore(); }
      break; }
    case 'fractal': {
      const type = p.type || 'tree', depth = 4 + Math.round(cx2 * 6), M = Math.min(W, H);
      ctx.strokeStyle = pal[0]; ctx.fillStyle = pal[0]; ctx.lineCap = 'round';
      if (type === 'tree') { const go = (x, y, a, L, d) => { if (d === 0) return; const x2 = x + Math.cos(a) * L, y2 = y + Math.sin(a) * L; ctx.strokeStyle = pal[(depth - d) % pal.length]; ctx.lineWidth = Math.max(0.5, d * 0.9 * sc); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
          const sp = 0.3 + dens * 0.5; go(x2, y2, a - sp + (r() - 0.5) * rand, L * r.range(0.65, 0.78), d - 1); go(x2, y2, a + sp + (r() - 0.5) * rand, L * r.range(0.65, 0.78), d - 1); if (r() < rand * 0.3) go(x2, y2, a + (r() - 0.5) * 0.3, L * 0.6, d - 1); };
        go(cx, y1 - 4, -Math.PI / 2, M * 0.28, Math.min(depth + 2, 13)); }
      else if (type === 'sierpinski') { const go = (a, b, c, d) => { if (d === 0) { ctx.fillStyle = pal[(Math.round(a[0] + a[1]) >> 4) % pal.length]; ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...c); ctx.closePath(); ctx.fill(); return; }
          const m = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; go(a, m(a, b), m(a, c), d - 1); go(m(a, b), b, m(b, c), d - 1); go(m(a, c), m(b, c), c, d - 1); };
        const h = M * 0.9; go([cx, cy - h / 2], [cx - h / 1.73, cy + h / 2], [cx + h / 1.73, cy + h / 2], Math.min(depth, 8)); }
      else if (type === 'circles') { const go = (x, y, rr, d) => { if (d === 0 || rr < 1.5) return; ctx.strokeStyle = pal[d % pal.length]; ctx.lineWidth = Math.max(0.5, rr * 0.03); ctx.beginPath(); ctx.arc(x, y, rr, 0, TAU); ctx.stroke();
          const k = 3 + Math.round(dens * 3); for (let i = 0; i < k; i++) { const a = i * TAU / k + d; go(x + Math.cos(a) * rr * 0.5, y + Math.sin(a) * rr * 0.5, rr * (0.38 + rand * 0.1), d - 1); } };
        go(cx, cy, M * 0.46, Math.min(depth, 6)); }
      else if (type === 'dragon') { let pts = [[0, 0], [1, 0]]; const it = Math.min(depth + 6, 15);
        for (let i = 0; i < it; i++) { const piv = pts[pts.length - 1], add = []; for (let j = pts.length - 2; j >= 0; j--) { const q = pts[j]; add.push([piv[0] - (q[1] - piv[1]), piv[1] + (q[0] - piv[0])]); } pts = pts.concat(add); }
        let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const q of pts) { a = Math.min(a, q[0]); b = Math.min(b, q[1]); c = Math.max(c, q[0]); d = Math.max(d, q[1]); }
        const s = Math.min(W / (c - a), H / (d - b)) * 0.9; ctx.lineWidth = Math.max(0.6, s * 0.4); ctx.lineJoin = 'round';
        const seg = Math.ceil(pts.length / pal.length);
        for (let k = 0; k < pal.length; k++) { ctx.strokeStyle = pal[k]; ctx.beginPath(); for (let j = k * seg; j < Math.min(pts.length, (k + 1) * seg + 1); j++) ctx.lineTo(cx + (pts[j][0] - (a + c) / 2) * s, cy + (pts[j][1] - (b + d) / 2) * s); ctx.stroke(); } }
      else { const go = (x, y, s, d) => { if (d === 0 || s < 2) return; ctx.strokeStyle = pal[d % pal.length]; ctx.lineWidth = Math.max(0.5, s * 0.02); ctx.strokeRect(x - s / 2, y - s / 2, s, s);
          const h = s / 2; for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) if (r() < 0.55 + dens * 0.45) go(x + dx * h / 1, y + dy * h / 1, s * 0.47, d - 1); };
        go(cx, cy, M * 0.5, Math.min(depth, 7)); }
      break; }
    case 'pattern': {
      const type = p.type || 'grid', u = Math.max(10, 44 * sc), cols = Math.ceil(W / u) + 1, rows = Math.ceil(H / u) + 1;
      if (pal.length > 1) { ctx.fillStyle = pal[pal.length - 1]; ctx.fillRect(x0, y0, W, H); }
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        const X = x0 + i * u + (type === 'diamonds' && j % 2 ? u / 2 : 0), Y = y0 + j * u, q = rng(op.seed + i * 977 + j * 131), c = pal[q.int(0, Math.max(0, pal.length - 2))];
        ctx.fillStyle = c; ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, u * 0.08); ctx.save(); ctx.translate(X + u / 2, Y + u / 2); ctx.rotate(Math.floor(q() * 4) * Math.PI / 2 * rand * 2);
        const s = u * (0.25 + dens * 0.25); ctx.beginPath();
        if (type === 'grid') { const t = q.int(0, 4); if (t === 0) ctx.arc(0, 0, s, 0, TAU); else if (t === 1) ctx.rect(-s, -s, s * 2, s * 2); else if (t === 2) { ctx.moveTo(-s, s); ctx.lineTo(0, -s); ctx.lineTo(s, s); ctx.closePath(); } else if (t === 3) { ctx.arc(-u / 2, -u / 2, u / 2, 0, Math.PI / 2); ctx.lineTo(-u / 2, -u / 2); } else { ctx.rect(-u / 2, -s / 3, u, s / 1.5); } ctx.fill(); }
        else if (type === 'diamonds') { ctx.moveTo(0, -s * 1.2); ctx.lineTo(s, 0); ctx.lineTo(0, s * 1.2); ctx.lineTo(-s, 0); ctx.closePath(); q() < cx2 ? ctx.stroke() : ctx.fill(); }
        else if (type === 'arches') { ctx.arc(0, u / 2, u / 2 - ctx.lineWidth, Math.PI, 0); ctx.stroke(); if (q() < cx2) { ctx.beginPath(); ctx.arc(0, u / 2, u / 4, Math.PI, 0); ctx.stroke(); } }
        else { for (let k = 0; k < 2 + Math.round(cx2 * 4); k++) { ctx.fillStyle = pal[q.int(0, pal.length - 1)]; ctx.save(); ctx.translate(q.range(-u / 2, u / 2), q.range(-u / 2, u / 2)); ctx.rotate(q() * TAU); ctx.fillRect(-s / 2, -s / 6, s, s / 3); ctx.restore(); } }
        ctx.restore();
      } break; }
    case 'truchet': {
      const u = Math.max(8, 36 * sc), cols = Math.ceil(W / u), rows = Math.ceil(H / u); ctx.lineWidth = Math.max(1, u * (0.08 + dens * 0.25)); ctx.lineCap = 'butt';
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const q = rng(op.seed + i * 7919 + j * 104729), X = x0 + i * u, Y = y0 + j * u; ctx.strokeStyle = pal[(q() < rand ? q.int(0, pal.length - 1) : (i + j) % Math.min(2, pal.length))]; ctx.beginPath();
        if (q() < 0.5) { ctx.arc(X, Y, u / 2, 0, Math.PI / 2); ctx.moveTo(X + u, Y + u / 2); ctx.arc(X + u, Y + u, u / 2, -Math.PI / 2, -Math.PI, true); }
        else { ctx.arc(X + u, Y, u / 2, Math.PI / 2, Math.PI); ctx.moveTo(X + u / 2, Y + u); ctx.arc(X, Y + u, u / 2, -Math.PI / 2, 0); }
        ctx.stroke(); if (q() < cx2 * 0.3) { ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.arc(X + u / 2, Y + u / 2, u * 0.12, 0, TAU); ctx.fill(); } }
      break; }
    case 'flow': {
      const n = Math.round(80 + dens * 900 * (W * H) / 640000), f = 1.6 / (sc * 300), L = 40 + cx2 * 260; ctx.lineCap = 'round';
      for (let i = 0; i < n; i++) { let x = x0 + r() * W, y = y0 + r() * H; ctx.strokeStyle = pal[r.int(0, pal.length - 1)]; ctx.globalAlpha = 0.5 + r() * 0.5; ctx.lineWidth = r.range(0.6, 2.8) * sc; ctx.beginPath(); ctx.moveTo(x, y);
        for (let s = 0; s < L; s += 2) { const a = fbm(x * f, y * f, sd, 3) * TAU * (2 + rand * 3); x += Math.cos(a) * 2; y += Math.sin(a) * 2; ctx.lineTo(x, y); } ctx.stroke(); }
      ctx.globalAlpha = 1; break; }
  }
  ctx.restore();
}

/** Tile for using a generator as a repeating paint. */
const tileCache = new Map();
export function genTile(paint, res = 1) {
  const key = JSON.stringify([paint.gen, paint.params, paint.seed, paint.pal, res]);
  if (tileCache.has(key)) return tileCache.get(key);
  const S = 384, cv = makeCanvas(S * res, S * res), g = cv.getContext('2d'); g.scale(res, res);
  renderGen(g, { kind: paint.gen, bb: [0, 0, S, S], params: paint.params, pal: paint.pal, seed: paint.seed });
  const t = { canvas: cv, w: S, h: S, res };
  tileCache.set(key, t); if (tileCache.size > 24) tileCache.delete(tileCache.keys().next().value);
  return t;
}
void mix;
