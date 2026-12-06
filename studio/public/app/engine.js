// Rendering engine: an effectively infinite tiled canvas per layer, deterministic op
// rasterisation, partial rebuilds for collaborative undo, view compositing, export.
import { makeCanvas, clamp } from './util.js';
import { paintStyle, paintBase } from './paint.js';
import { BRUSHES, renderStroke, brushPad } from './brushes.js';
import { renderShape, shapeBBox } from './shapes.js';
import { renderGen, genTile } from './gens.js';

export const TILE = 512;
export const PAPER = '#f4f2ec';
const MAX_RASTER = 2400 * 2400;
const ENV1 = { scale: 1, genTile };

// ---------------------------------------------------------------- symmetry
export function symMatrices(sym) {
  const I = [new DOMMatrix()];
  if (!sym || !sym.m || sym.m === 'none') return I;
  const { cx = 0, cy = 0 } = sym, n = clamp(Math.round(sym.n || 6), 2, 48), a0 = (sym.a || 0) * Math.PI / 180;
  const about = (fn) => fn(new DOMMatrix().translate(cx, cy)).translate(-cx, -cy);
  const rot = (deg) => about(m => m.rotate(deg));
  const mirror = (deg) => about(m => m.rotate(deg).scale(1, -1).rotate(-deg));
  const out = [new DOMMatrix()];
  switch (sym.m) {
    case 'h': out.push(mirror(90)); break;
    case 'v': out.push(mirror(0)); break;
    case 'quad': out.push(mirror(90), mirror(0), rot(180)); break;
    case 'oct': for (let k = 1; k < 4; k++) out.push(rot(k * 90)); for (let k = 0; k < 4; k++) out.push(mirror(k * 45)); break;
    case 'radial': for (let k = 1; k < n; k++) out.push(rot(k * 360 / n)); break;
    case 'kaleido': for (let k = 1; k < n; k++) out.push(rot(k * 360 / n)); for (let k = 0; k < n; k++) out.push(mirror(k * 180 / n + (sym.a || 0))); break;
    case 'free': { const s = clamp(sym.s ?? 0.92, 0.5, 1.2); for (let k = 1; k < n; k++) out.push(about(m => m.rotate((sym.a || 15) * k).scale(Math.pow(s, k)))); break; }
  }
  void a0;
  return out;
}
export function symBBox(bb, sym) {
  const M = symMatrices(sym); if (M.length === 1) return bb;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const m of M) for (const [x, y] of [[bb[0], bb[1]], [bb[2], bb[1]], [bb[0], bb[3]], [bb[2], bb[3]]]) {
    const p = m.transformPoint({ x, y }); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  return [x0, y0, x1, y1];
}
/** Compute the world bbox an op will paint (including symmetry). */
export function opBBox(op) {
  let bb;
  if (op.t === 'stroke') { const P = op.pts; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < P.length; i += 3) { if (P[i] < x0) x0 = P[i]; if (P[i] > x1) x1 = P[i]; if (P[i + 1] < y0) y0 = P[i + 1]; if (P[i + 1] > y1) y1 = P[i + 1]; }
    const pad = brushPad(op); bb = [x0 - pad, y0 - pad, x1 + pad, y1 + pad]; }
  else if (op.t === 'shape') bb = shapeBBox(op);
  else bb = op.bb;
  bb = symBBox(bb, op.sym);
  return bb.map(v => Math.round(v));
}

// ---------------------------------------------------------------- op drawing (world coords)
function effectivePaint(op) {
  const b = op.t === 'stroke' ? BRUSHES[op.brush] : null;
  if (b && b.tex) return { k: 't', name: b.tex, c1: paintBase(op.paint), c2: null, intensity: op.intensity ?? 0.7, detail: op.dens ?? 0.5, scale: op.scale ?? 1, rot: op.rot || 0, seed: 1 };
  return op.paint;
}
function needsMask(op) {
  if (op.t === 'gen') return false;
  const b = op.t === 'stroke' ? BRUSHES[op.brush] : null;
  if (b && (b.self || b.erase)) return false;
  if (b && (b.tex || b.forceMask)) return true;
  if (op.t === 'fill' || op.t === 'image') return op.t === 'fill';
  const p = op.paint; if (!p || p.k === 's') return false;
  if (p.k === 'g' && p.type === 'stroke' && b && b.kind === 'dab') return false;
  return true;
}
/** Draw op geometry into ctx (current transform maps world->pixels). Returns dab count. */
export function drawOpCore(ctx, op, env = ENV1, from = 0, opts = {}) {
  const mask = needsMask(op), paint = effectivePaint(op);
  op._mask = mask;
  if (!mask && op.t !== 'gen') op._style = op.paint && op.paint.k !== 's' ? paintStyle(ctx, paint, op.bb, env) : paintBase(op.paint);
  if (op.t === 'fill' || op.t === 'image') {
    if (!op._img) return 0;
    ctx.save(); ctx.imageSmoothingEnabled = !op.px; ctx.drawImage(op._img, op.bb[0], op.bb[1], op.bb[2] - op.bb[0], op.bb[3] - op.bb[1]); ctx.restore();
  } else if (op.t === 'gen') {
    renderGen(ctx, env.scale > 1.5 ? { ...op, _hq: true } : op);
    return 0;
  } else {
    const M = symMatrices(op.sym); let count = 0;
    for (const m of M) {
      ctx.save(); ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
      if (op.t === 'stroke') count = renderStroke(ctx, op, env, from); else renderShape(ctx, op);
      ctx.restore();
    }
    const b = op.t === 'stroke' ? BRUSHES[op.brush] : null;
    if (b && b.post && !opts.noPost) b.post(ctx, op, op.bb, env);
    if (!mask) return count;
    ctx.save(); ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = paintStyle(ctx, paint, op.bb, env);
    ctx.fillRect(op.bb[0], op.bb[1], op.bb[2] - op.bb[0], op.bb[3] - op.bb[1]); ctx.restore();
    return count;
  }
  if (mask) { ctx.save(); ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = paintStyle(ctx, paint, op.bb, env); ctx.fillRect(op.bb[0], op.bb[1], op.bb[2] - op.bb[0], op.bb[3] - op.bb[1]); ctx.restore(); }
  return 0;
}
const isExpensive = (op) => op.t === 'gen' || op.t === 'fill' || (op.t === 'stroke' && !!(BRUSHES[op.brush] || {}).post) || (op.t === 'stroke' && op.pts.length > 1500 && (BRUSHES[op.brush] || {}).cat !== 'basic');

// ---------------------------------------------------------------- engine
export class Engine {
  constructor() {
    this.layers = new Map(); // id -> {meta, tiles: Map}
    this.order = [];
    this.ops = []; this.byId = new Map();
    this.queue = [];
    this.scratch = makeCanvas(256, 256); this.sctx = this.scratch.getContext('2d', { willReadFrequently: false });
    this.cachePx = 0; this.cacheList = []; this.cacheBudget = (matchMedia('(pointer: coarse)').matches ? 10 : 36) * 1e6;
    this.dirty = true; this.onProgress = null; this.version = 0;
  }
  reset() { for (const L of this.layers.values()) L.tiles.clear(); this.ops = []; this.byId.clear(); this.queue = []; this.cacheList = []; this.cachePx = 0; this.dirty = true; this.version++; }
  setLayers(list) {
    const ids = new Set(list.map(l => l.id));
    for (const id of [...this.layers.keys()]) if (!ids.has(id)) this.layers.delete(id);
    for (const m of list) { const L = this.layers.get(m.id); if (L) L.meta = m; else this.layers.set(m.id, { meta: m, tiles: new Map() }); }
    this.order = list.map(l => l.id); this.dirty = true;
  }
  tile(L, tx, ty, create) {
    const k = tx + ',' + ty; let t = L.tiles.get(k);
    if (!t && create) { const c = makeCanvas(TILE, TILE); t = { c, g: c.getContext('2d'), tx, ty }; L.tiles.set(k, t); }
    return t;
  }

  // -- op list management
  insertSorted(op) {
    const s = op.seq ?? Infinity; let i = this.ops.length;
    while (i > 0 && (this.ops[i - 1].seq ?? Infinity) > s) i--;
    this.ops.splice(i, 0, op); return i;
  }
  /** Add an op. local=true renders immediately. Remote ops that land beneath our own
   *  still-unconfirmed ops trigger a local rebuild so every client converges. */
  add(op, local = false) {
    if (this.byId.has(op.id)) { const ex = this.byId.get(op.id); if (op.seq != null && ex.seq == null) { ex.seq = op.seq; this.ops.splice(this.ops.indexOf(ex), 1); this.insertSorted(ex); } return ex; }
    this.byId.set(op.id, op); const idx = this.insertSorted(op);
    if (op.mask || op.src) this.decode(op);
    let reorder = false;
    if (!local && op.seq != null) for (let i = idx + 1; i < this.ops.length; i++) { const o = this.ops[i]; if (o._done && o.layer === op.layer && !o.dead && overlaps(o.bb, op.bb)) { reorder = true; break; } }
    if (reorder) { op._queued = false; this.decodeThen(op, () => { op._done = true; this.rebuild(op.layer, op.bb); }); }
    else { this.queue.push(op); op._queued = true; if (local) this.pump(Infinity); }
    return op;
  }
  confirm(id, seq) { const o = this.byId.get(id); if (!o || o.seq != null) return; o.seq = seq; this.ops.splice(this.ops.indexOf(o), 1); this.insertSorted(o); }
  decode(op) {
    if (op._img || op._loading) return; op._loading = true;
    const im = new Image(); im.onload = () => { op._img = im; op._loading = false; this.dirty = true; if (op._after) { const f = op._after; op._after = null; f(); } };
    im.onerror = () => { op._loading = false; op._bad = true; }; im.src = op.mask || op.src;
  }
  decodeThen(op, fn) { if (!(op.mask || op.src) || op._img) fn(); else { op._after = fn; this.decode(op); } }
  kill(id) { const o = this.byId.get(id); if (!o || o.dead) return; o.dead = 1; if (o._done) this.rebuild(o.layer, o.t === 'clear' ? null : o.bb); }
  revive(op) { let o = this.byId.get(op.id); if (!o) { this.add({ ...op, dead: undefined }); return; } if (!o.dead) return; delete o.dead; if (o._done) this.rebuild(o.layer, o.t === 'clear' ? null : o.bb); }
  remove(id) { const o = this.byId.get(id); if (!o) return; this.byId.delete(id); this.ops.splice(this.ops.indexOf(o), 1); if (o._done && !o.dead) this.rebuild(o.layer, o.bb); }

  /** Render queued ops within a time budget (ms). Returns remaining queue length. */
  pump(budget = 10) {
    const t0 = performance.now(); let n = 0;
    while (this.queue.length) {
      const op = this.queue[0];
      if ((op.mask || op.src) && !op._img && !op._bad) { if (!op._loading) this.decode(op); break; }
      this.queue.shift(); op._queued = false;
      if (!op.dead && this.byId.has(op.id)) { this.renderOp(op); }
      op._done = true; n++;
      if (performance.now() - t0 > budget) break;
    }
    if (n) { this.dirty = true; this.version++; }
    if (this.onProgress) this.onProgress(this.queue.length);
    return this.queue.length;
  }

  // -- rasterisation
  raster(op, s = 1) {
    const bb = op.bb, w = Math.ceil((bb[2] - bb[0]) * s), h = Math.ceil((bb[3] - bb[1]) * s);
    if (w <= 0 || h <= 0 || w * h > MAX_RASTER) return null;
    if (s === 1 && op._raster) return op._raster;
    const keep = s === 1 && isExpensive(op) && w * h < this.cacheBudget / 6;
    let cv, g;
    if (keep) { cv = makeCanvas(w, h); g = cv.getContext('2d', { willReadFrequently: !!(BRUSHES[op.brush] || {}).post }); }
    else { if (this.scratch.width < w || this.scratch.height < h) { this.scratch.width = Math.max(w, this.scratch.width); this.scratch.height = Math.max(h, this.scratch.height); } cv = this.scratch; g = this.sctx; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); }
    g.save(); g.beginPath(); g.rect(0, 0, w, h); g.clip(); g.setTransform(s, 0, 0, s, -bb[0] * s, -bb[1] * s);
    try { drawOpCore(g, op, s === 1 ? ENV1 : { scale: s, genTile }); } catch (e) { console.warn('op render failed', op.t, op.brush || op.kind, e); }
    g.restore();
    const r = { c: cv, x: bb[0], y: bb[1], w, h, s };
    if (keep) { op._raster = r; this.cacheList.push(op); this.cachePx += w * h; while (this.cachePx > this.cacheBudget && this.cacheList.length > 1) { const o = this.cacheList.shift(); if (o._raster) { this.cachePx -= o._raster.w * o._raster.h; o._raster = null; } } }
    return r;
  }
  /** Composite op onto target ctx whose pixel = (world - (ox,oy)) * s. */
  blit(g, op, r, s, ox, oy, tw, th) {
    g.save(); g.globalAlpha = op.alpha ?? 1; g.globalCompositeOperation = op.blend || 'source-over';
    const sx = Math.max(0, (ox - r.x) * s), sy = Math.max(0, (oy - r.y) * s);
    const dx = Math.max(0, (r.x - ox) * s), dy = Math.max(0, (r.y - oy) * s);
    const w = Math.min(r.w - sx, tw - dx), h = Math.min(r.h - sy, th - dy);
    if (w > 0 && h > 0) g.drawImage(r.c, sx, sy, w, h, dx, dy, w, h);
    g.restore();
  }
  /** Fallback for very large ops: render directly per target via a target-sized scratch. */
  direct(g, op, s, ox, oy, tw, th) {
    const sc = makeCanvas(tw, th), sg = sc.getContext('2d'); sg.setTransform(s, 0, 0, s, -ox * s, -oy * s);
    try { drawOpCore(sg, op, { scale: s, genTile }); } catch (e) { console.warn(e); }
    g.save(); g.globalAlpha = op.alpha ?? 1; g.globalCompositeOperation = op.blend || 'source-over'; g.drawImage(sc, 0, 0); g.restore();
  }
  renderOp(op, only = null) {
    const L = this.layers.get(op.layer); if (!L) return;
    if (op.t === 'clear') { for (const t of L.tiles.values()) if (!only || only.has(t)) t.g.clearRect(0, 0, TILE, TILE); return; }
    const bb = op.bb; if (!bb) return;
    const tx0 = Math.floor(bb[0] / TILE), ty0 = Math.floor(bb[1] / TILE), tx1 = Math.floor((bb[2] - 1) / TILE), ty1 = Math.floor((bb[3] - 1) / TILE);
    const r = this.raster(op, 1);
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
      let t;
      if (only) { t = L.tiles.get(tx + ',' + ty); if (!t || !only.has(t)) continue; }
      else { if (op.blend === 'destination-out' && !L.tiles.get(tx + ',' + ty)) continue; t = this.tile(L, tx, ty, true); }
      if (r) this.blit(t.g, op, r, 1, tx * TILE, ty * TILE, TILE, TILE); else this.direct(t.g, op, 1, tx * TILE, ty * TILE, TILE, TILE);
    }
  }
  /** Re-render the tiles of a layer intersecting bb (null = whole layer). */
  rebuild(layerId, bb) {
    const L = this.layers.get(layerId); if (!L) return;
    let only = new Set();
    if (!bb) { for (const t of L.tiles.values()) only.add(t); }
    else { const tx0 = Math.floor(bb[0] / TILE), ty0 = Math.floor(bb[1] / TILE), tx1 = Math.floor((bb[2] - 1) / TILE), ty1 = Math.floor((bb[3] - 1) / TILE);
      for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) only.add(this.tile(L, tx, ty, true)); }
    for (const t of only) t.g.clearRect(0, 0, TILE, TILE);
    // ops on this layer, starting from the last live clear
    const list = this.ops.filter(o => o.layer === layerId && o._done && !o.dead);
    let start = 0; for (let i = list.length - 1; i >= 0; i--) if (list[i].t === 'clear') { start = i + 1; break; }
    const region = bb ? [Math.floor(bb[0] / TILE) * TILE, Math.floor(bb[1] / TILE) * TILE, (Math.floor((bb[2] - 1) / TILE) + 1) * TILE, (Math.floor((bb[3] - 1) / TILE) + 1) * TILE] : null;
    for (let i = start; i < list.length; i++) { const o = list[i]; if (!region || overlaps(o.bb, region)) this.renderOp(o, only); }
    this.dirty = true; this.version++;
  }
  /** Re-render everything (after structural layer changes). */
  rebuildAll() { for (const L of this.layers.values()) L.tiles.clear(); this.queue = this.ops.filter(o => !o.dead); for (const o of this.queue) { o._done = false; o._queued = true; } this.dirty = true; }

  // -- view
  drawView(g, cam, W, H, dpr, wet) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
    const z = Math.max(0.01, cam.z || 1), x0 = cam.x, y0 = cam.y, x1 = x0 + W / z, y1 = y0 + H / z;
    const tx0 = Math.floor(x0 / TILE), ty0 = Math.floor(y0 / TILE), tx1 = Math.floor(x1 / TILE), ty1 = Math.floor(y1 / TILE);
    g.imageSmoothingEnabled = z < 1.5; g.imageSmoothingQuality = 'medium';
    const sx = (wx) => Math.round((wx - x0) * z * dpr) / dpr, sy = (wy) => Math.round((wy - y0) * z * dpr) / dpr;
    for (const id of this.order) {
      const L = this.layers.get(id); if (!L) continue;
      if (L.meta.visible !== false) {
        g.globalAlpha = L.meta.opacity ?? 1; g.globalCompositeOperation = L.meta.blend || 'source-over';
        for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
          const t = L.tiles.get(tx + ',' + ty); if (!t) continue;
          const a = sx(tx * TILE), b = sy(ty * TILE); g.drawImage(t.c, a, b, sx((tx + 1) * TILE) - a, sy((ty + 1) * TILE) - b);
        }
      }
      if (wet) for (const w of wet) if (w.layer === id && w.canvas) {
        g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = (w.alpha ?? 1) * (L.meta.opacity ?? 1);
        g.globalCompositeOperation = w.erase ? 'source-over' : (w.blend || 'source-over'); if (w.erase) g.globalAlpha = 0.65; g.drawImage(w.canvas, 0, 0); g.restore();
      }
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  /** Bounds of all visible content (world). */
  contentBounds() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const lastClear = new Map(); for (const o of this.ops) if (!o.dead && o.t === 'clear') lastClear.set(o.layer, o);
    const passed = new Set();
    for (const o of this.ops) {
      if (o.dead) continue; const lc = lastClear.get(o.layer); if (lc && !passed.has(o.layer)) { if (o === lc) passed.add(o.layer); continue; }
      if (!o.bb || o.blend === 'destination-out') continue; const L = this.layers.get(o.layer); if (!L || L.meta.visible === false) continue;
      x0 = Math.min(x0, o.bb[0]); y0 = Math.min(y0, o.bb[1]); x1 = Math.max(x1, o.bb[2]); y1 = Math.max(y1, o.bb[3]);
    }
    return x0 === Infinity ? null : [x0, y0, x1, y1];
  }
  /** Composite a world rect into a new canvas at scale s. Uses tiles at s<=1, re-renders ops above. */
  composite(rect, s = 1, { paper = true, layers = null, fresh = s > 1 } = {}) {
    const [x0, y0, x1, y1] = rect, W = Math.max(1, Math.round((x1 - x0) * s)), H = Math.max(1, Math.round((y1 - y0) * s));
    const out = makeCanvas(W, H), g = out.getContext('2d');
    if (paper) { g.fillStyle = PAPER; g.fillRect(0, 0, W, H); }
    for (const id of (layers || this.order)) {
      const L = this.layers.get(id); if (!L || (L.meta.visible === false && !layers)) continue;
      const lc = this.layerCanvas(id, rect, s, fresh);
      g.globalAlpha = L.meta.opacity ?? 1; g.globalCompositeOperation = layers ? 'source-over' : (L.meta.blend || 'source-over'); g.drawImage(lc, 0, 0);
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    return out;
  }
  layerCanvas(id, rect, s, fresh) {
    const L = this.layers.get(id), [x0, y0, x1, y1] = rect, W = Math.max(1, Math.round((x1 - x0) * s)), H = Math.max(1, Math.round((y1 - y0) * s));
    const c = makeCanvas(W, H), g = c.getContext('2d');
    if (!fresh) {
      g.imageSmoothingEnabled = s < 1;
      for (const t of L.tiles.values()) { const wx = t.tx * TILE, wy = t.ty * TILE; if (wx > x1 || wy > y1 || wx + TILE < x0 || wy + TILE < y0) continue; g.drawImage(t.c, (wx - x0) * s, (wy - y0) * s, TILE * s, TILE * s); }
      return c;
    }
    const list = this.ops.filter(o => o.layer === id && !o.dead && o._done);
    let start = 0; for (let i = list.length - 1; i >= 0; i--) if (list[i].t === 'clear') { start = i + 1; break; }
    for (let i = start; i < list.length; i++) { const o = list[i]; if (!o.bb || !overlaps(o.bb, rect)) continue; const r = this.raster(o, s); if (r) this.blit(g, o, r, s, x0, y0, W, H); else this.direct(g, o, s, x0, y0, W, H); }
    return c;
  }
}
export function overlaps(a, b) { return a && b && a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]; }
