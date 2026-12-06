// Tool registry: categories, tools, per-tool defaults, and live-rendered tool previews.
import { BRUSHES } from './brushes.js';
import { SHAPES } from './shapes.js';
import { GENS } from './gens.js';
import { drawOpCore } from './engine.js';
import { makeCanvas } from './util.js';
import { genTile } from './gens.js';

const I = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const CATS = [
  ['draw', 'Draw', I('<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/>')],
  ['shapes', 'Shapes', I('<rect x="3" y="11" width="9" height="9" rx="1"/><circle cx="16" cy="8" r="5"/>')],
  ['pixel', 'Pixel', I('<path d="M4 4h5v5H4zM9 9h5v5H9zM14 4h5v5h-5zM4 14h5v5H4zM14 14h5v5h-5z"/>')],
  ['pattern', 'Pattern', I('<path d="M3 7l4-4M3 13L13 3M3 19L19 3M9 21L21 9M15 21l6-6"/>')],
  ['texture', 'Texture', I('<circle cx="6" cy="6" r="1.2"/><circle cx="12" cy="5" r="1"/><circle cx="18" cy="7" r="1.5"/><circle cx="8" cy="12" r="1.6"/><circle cx="15" cy="12" r="1"/><circle cx="5" cy="18" r="1"/><circle cx="11" cy="18" r="1.4"/><circle cx="18" cy="17" r="1.1"/>')],
  ['geometry', 'Geometry', I('<path d="M12 2l8.7 5v10L12 22l-8.7-5V7z"/><circle cx="12" cy="12" r="4"/>')],
  ['organic', 'Organic', I('<path d="M5 19c6-1 11-6 13-15C9 5 4 10 5 19z"/><path d="M5 19c3-4 6-7 10-10"/>')],
  ['gen', 'Generate', I('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>')],
];

export const TOOLS = [];
const T = (id, name, cat, kind, extra = {}) => TOOLS.push({ id, name, cat, kind, ...extra });
for (const b of ['pencil', 'pen', 'marker', 'ink', 'paint', 'soft', 'hard', 'spray', 'air', 'eraser']) T(b, BRUSHES[b].name, 'draw', 'brush', { brush: b });
T('fill', 'Fill bucket', 'draw', 'fill'); T('picker', 'Colour picker', 'draw', 'picker');
for (const s of ['line', 'rect', 'frect', 'circle', 'fcircle', 'ellipse', 'polygon', 'star', 'freeform', 'curve']) T(s, SHAPES[s], 'shapes', 'shape', { shape: s });
T('px1', 'Single pixel', 'pixel', 'brush', { brush: 'px1' }); T('pxb', 'Pixel brush', 'pixel', 'brush', { brush: 'pxb' }); T('pxe', 'Pixel eraser', 'pixel', 'brush', { brush: 'pxe' });
T('pxline', 'Pixel line', 'pixel', 'shape', { shape: 'pxline' }); T('pxrect', 'Pixel rectangle', 'pixel', 'shape', { shape: 'pxrect' }); T('pxcircle', 'Pixel circle', 'pixel', 'shape', { shape: 'pxcircle' });
T('pxfill', 'Pixel fill', 'pixel', 'fill', { pixel: true }); T('pxspray', 'Pixel spray', 'pixel', 'brush', { brush: 'pxspray' }); T('pxpat', 'Pixel pattern brush', 'pixel', 'brush', { brush: 'pxpat' });
T('patbrush', 'Pattern brush', 'pattern', 'brush', { brush: 'patbrush', paint: 'pattern' }); T('patsoft', 'Pattern airbrush', 'pattern', 'brush', { brush: 'patsoft', paint: 'pattern' });
T('patrect', 'Pattern rectangle', 'pattern', 'shape', { shape: 'frect', paint: 'pattern' }); T('patcircle', 'Pattern circle', 'pattern', 'shape', { shape: 'fcircle', paint: 'pattern' });
T('patlasso', 'Pattern lasso', 'pattern', 'shape', { shape: 'freeform', paint: 'pattern' }); T('patfill', 'Pattern fill', 'pattern', 'fill', { paint: 'pattern' });
for (const b of ['grain', 'noise', 'sand', 'concrete', 'marble', 'wood', 'fabric', 'paperfib', 'speckles', 'splatter', 'scratches', 'dots', 'hatch', 'stipple', 'bubbles', 'clouds', 'smoke', 'cellular', 'crystal', 'metallic', 'static', 'halftone']) T(b, BRUSHES[b].name, 'texture', 'brush', { brush: b });
for (const s of ['nested', 'spiral', 'polyrep', 'recsq', 'sierpinski', 'koch', 'rose', 'spiro', 'radial', 'fractree']) T(s, SHAPES[s], 'geometry', 'shape', { shape: s });
for (const b of ['ribbon', 'liquid', 'blobs', 'cells', 'branch', 'veins', 'tendrils', 'waveform', 'fluid', 'wobble']) T(b, BRUSHES[b].name, 'organic', 'brush', { brush: b });
for (const [g, name] of GENS) T('gen-' + g, name, 'gen', 'gen', { gen: g });
export const toolById = Object.fromEntries(TOOLS.map(t => [t.id, t]));

const SHAPE_N = { polygon: 6, star: 5, nested: 8, spiral: 5, polyrep: 6, recsq: 6, sierpinski: 5, koch: 3, rose: 5, spiro: 6, radial: 6, fractree: 6 };
export function defaultSettings(t) {
  const b = t.brush ? BRUSHES[t.brush] : null;
  const s = { size: b ? b.size : (t.shape && t.shape.startsWith('px') ? 1 : 4), alpha: 1, hard: b && b.hard != null ? b.hard : 0.6, spacing: b ? b.spacing : 0.25, smooth: 0.35,
    dens: 0.5, jit: 0.5, scale: 1, rot: 0, intensity: 0.7, blend: 'source-over', pr: true, n: SHAPE_N[t.shape] || 6, fill: false, dash: false,
    cells: t.brush === 'pxb' || t.brush === 'pxe' ? 2 : t.brush === 'pxspray' ? 3 : 4, ppat: 'checker', tol: 40, sample: 'all',
    gen: { rand: 0.5, complex: 0.5, scale: 1, dens: 0.5, type: undefined, sym: 0, angle: 30 } };
  if (t.brush === 'pencil' || t.brush === 'pen') s.smooth = 0.25;
  if (t.brush === 'ink' || t.brush === 'liquid') s.smooth = 0.5;
  if (t.cat === 'pixel') s.smooth = 0;
  if (t.cat === 'geometry') s.size = 2;
  if (t.shape === 'frect' || t.shape === 'fcircle' || t.shape === 'freeform') s.fill = true;
  return s;
}

// ---------------------------------------------------------------- previews
const PREV_INK = '#141418', PREV_PAL = ['#141418', '#ff3d8b', '#3b7bff', '#ffd23f', '#f4f2ec'];
export function toolPreview(t, state) {
  const W = 120, H = 90, dpr = 2, c = makeCanvas(W * dpr, H * dpr), g = c.getContext('2d');
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, c.width, c.height); g.scale(dpr, dpr);
  const env = { scale: dpr, genTile };
  const curve = []; for (let i = 0; i <= 40; i++) { const u = i / 40; curve.push(14 + u * (W - 28), H / 2 + Math.sin(u * Math.PI * 2) * H * 0.22, 0.35 + 0.65 * Math.sin(u * Math.PI)); }
  const paint = t.paint === 'pattern' ? { k: 'p', name: state.pattern.name, scale: 10, spacing: 0.5, c1: PREV_INK, c2: null, density: 0.5, seed: 3 } : { k: 's', c: t.cat === 'organic' || t.cat === 'texture' ? '#1d3fbf' : PREV_INK };
  const iso = (op) => { const sc = makeCanvas(W * dpr, H * dpr), sg = sc.getContext('2d'); sg.scale(dpr, dpr); drawOpCore(sg, op, env); g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(sc, 0, 0); g.restore(); };
  try {
    if (t.kind === 'brush') {
      const b = BRUSHES[t.brush], size = b.pixel ? 1 : Math.min(b.size, t.cat === 'texture' ? 34 : t.cat === 'organic' ? (t.brush === 'branch' || t.brush === 'tendrils' || t.brush === 'veins' ? 7 : 22) : t.cat === 'pattern' ? 36 : 16);
      const op = { t: 'stroke', brush: t.brush, pts: curve, size, paint, seed: 7, pr: true, px: 6, cells: t.brush === 'pxpat' ? 3 : t.brush === 'pxspray' ? 2 : 1, ppat: 'checker', c2: null, dens: 0.6, jit: 0.5, scale: t.cat === 'texture' ? 0.7 : 0.8, intensity: 0.8, hard: b.hard };
      op.bb = [0, 0, W, H];
      if (b.erase) { g.fillStyle = '#ff3d8b'; g.fillRect(10, 18, W - 20, H - 36); g.globalCompositeOperation = 'destination-out'; op.paint = { k: 's', c: '#000' }; }
      if (b.pixel && t.brush !== 'pxe') { g.fillStyle = 'rgba(0,0,0,.06)'; for (let x = 0; x < W; x += 6) g.fillRect(x, 0, 0.5, H); for (let y = 0; y < H; y += 6) g.fillRect(0, y, W, 0.5); }
      const sc = makeCanvas(W * dpr, H * dpr), sg = sc.getContext('2d'); sg.scale(dpr, dpr); drawOpCore(sg, op, env); g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(sc, 0, 0); g.restore();
      g.globalCompositeOperation = 'source-over';
    } else if (t.kind === 'shape') {
      const k = t.shape, cx = W / 2, cy = H / 2, R = H * 0.38;
      let pts = [cx, cy, cx + R, cy - 0.001];
      if (['line', 'pxline'].includes(k)) pts = [16, H - 16, W - 16, 16];
      if (['rect', 'frect', 'ellipse', 'pxrect'].includes(k)) pts = [18, 16, W - 18, H - 16];
      if (k === 'freeform') pts = [20, 30, 50, 14, 98, 24, 92, 70, 50, 76, 26, 62];
      if (k === 'curve') pts = [14, 70, 40, 18, 80, 72, 106, 20];
      if (k === 'fractree') pts = [cx, H - 6, cx, H - 6 - R * 1.4];
      if (k === 'pxcircle') pts = [cx, cy, cx + R * 0.9, cy];
      const op = { t: 'shape', kind: k, pts, size: k.startsWith('px') ? 1 : 2.2, paint, n: SHAPE_N[k] || 6, fill: ['frect', 'fcircle', 'freeform'].includes(k), px: 6 };
      op.bb = [0, 0, W, H]; iso(op);
    } else if (t.kind === 'gen') {
      drawOpCore(g, { t: 'gen', kind: t.gen, bb: [4, 4, W - 4, H - 4], params: { rand: 0.5, complex: 0.45, scale: 0.35, dens: 0.5 }, pal: PREV_PAL, seed: 11 }, env);
    } else if (t.kind === 'fill') {
      g.fillStyle = t.paint === 'pattern' ? '#fff' : '#ff3d8b';
      g.beginPath(); g.moveTo(22, 64); g.bezierCurveTo(10, 30, 50, 8, 80, 22); g.bezierCurveTo(112, 36, 104, 76, 70, 76); g.closePath();
      if (t.paint === 'pattern') { const op = { t: 'shape', kind: 'freeform', pts: [22, 64, 30, 22, 80, 22, 104, 50, 70, 76], fill: true, paint, size: 2 }; op.bb = [0, 0, W, H]; iso(op); }
      else if (t.pixel) { g.fillStyle = '#3b7bff'; for (let x = 24; x < 96; x += 8) for (let y = 20; y < 72; y += 8) if ((x - 60) ** 2 / 1.6 + (y - 46) ** 2 < 900) g.fillRect(x, y, 8, 8); }
      else g.fill();
      g.strokeStyle = PREV_INK; g.lineWidth = 2.4; g.lineJoin = 'round'; g.beginPath(); g.moveTo(52, 52); g.lineTo(72, 32); g.lineTo(88, 48); g.lineTo(68, 68); g.closePath(); g.stroke(); g.beginPath(); g.moveTo(90, 50); g.quadraticCurveTo(98, 62, 92, 70); g.stroke();
    } else if (t.kind === 'picker') {
      g.strokeStyle = PREV_INK; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath(); g.moveTo(40, 66); g.lineTo(76, 30); g.stroke(); g.lineWidth = 9; g.beginPath(); g.moveTo(72, 34); g.lineTo(84, 22); g.stroke();
      g.fillStyle = '#ff3d8b'; g.beginPath(); g.arc(36, 70, 7, 0, Math.PI * 2); g.fill();
    }
  } catch (e) { console.warn('preview', t.id, e); }
  return c;
}
