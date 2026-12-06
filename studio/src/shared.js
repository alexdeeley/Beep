// Shared constants and helpers for the studio Worker and its two Durable
// Objects. Everything here is a direct port of the rules in the original Node
// server (server.js): same limits, same validation, same wording.

// ---- limits ---------------------------------------------------------------
export const DEFAULT_LIMITS = {
  maxRooms: 400,
  roomCreatesPerHourPerIp: 6,
  roomNameLen: 40,
  displayNameLen: 24,
  maxMsgBytes: 600 * 1024,          // single websocket message (Workers allow 1 MiB)
  maxOpBytes: 400 * 1024,           // one serialised op (fill masks are the big ones)
  maxPts: 12000,                    // numbers in a stroke's point array
  maxLiveOpsPerRoom: 60000,
  maxRoomBytes: 120 * 1024 * 1024,  // stored marks per room (SQLite, not memory)
  opsPerSecond: 40, opsBurst: 120,  // token bucket per connection
  chatLen: 300, chatPerMinute: 20,
  maxLayers: 24,
  maxPeersPerRoom: 60,
  thumbBytes: 90 * 1024,
  thumbEveryMs: 5000,               // at most one thumbnail upload per connection per 5 s
  emptyUserRoomTTL: 7 * 24 * 3600e3, // user rooms that were never drawn in
  chunkBytes: 600 * 1024,           // size of one `ops` message when streaming a room
  compactMinRows: 2000,             // tidy a room once it holds this many rows and over half could be dropped
  compactEveryMs: 30000,            // ...checking at most this often
  dirFlushMs: 700,                  // how often the directory pushes updates to people watching it
  roomReportMs: 1000,               // how soon a busy room tells the directory about itself
  staleCountMs: 180000,             // a room's head-count older than this is ignored
};

/** Tests (and only tests) may override limits with a LIMITS JSON variable. */
export function limitsFrom(env) {
  try { if (env && env.LIMITS) return { ...DEFAULT_LIMITS, ...JSON.parse(env.LIMITS) }; } catch { /* use defaults */ }
  return DEFAULT_LIMITS;
}

export const DEFAULT_ROOMS = [
  'The Texture Lab', 'Chromatic Dreams', 'Infinite Geometry', 'The Pattern Room',
  'Organic Matter', 'Monochrome', 'Color Explosion', 'The Quiet Studio',
  'Experimental Surfaces', 'The Big Canvas',
];

export const PEER_COLORS = ['#ff3d8b', '#38b6ff', '#ffd23f', '#3dffb0', '#b26bff', '#ff7a2f', '#7dff3d', '#ff4f4f',
  '#4fffea', '#ff9de2', '#9db4ff', '#f4ff61'];

export const OP_TYPES = new Set(['stroke', 'shape', 'gen', 'fill', 'clear']);
export const BLENDS = new Set(['source-over', 'multiply', 'screen', 'overlay', 'difference', 'exclusion',
  'lighter', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'hue',
  'saturation', 'color', 'luminosity', 'destination-out']);

// ---- helpers --------------------------------------------------------------
export const now = () => Date.now();

/** Random URL-safe id of n characters. */
export function rid(n = 8) {
  const bytes = crypto.getRandomValues(new Uint8Array(n + 4));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, n);
}

export const clampStr = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
export const slug = (s, len = 40) => clampStr(s, len).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'room';
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const utf8Len = (s) => new TextEncoder().encode(s).length;

/** Room ids are slugs, optionally followed by -xxxx; nothing else reaches a Durable Object. */
export const ROOM_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function randomColor() { return PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)]; }

/** Send on a socket that may already be gone. */
export function safeSend(ws, data) {
  try { ws.send(typeof data === 'string' ? data : JSON.stringify(data)); } catch { /* closed */ }
}

// ---- op validation --------------------------------------------------------
/** Returns an error string, or null when the op is acceptable for this room. */
export function validOp(op, layers, L) {
  if (!op || typeof op !== 'object') return 'bad op';
  if (!OP_TYPES.has(op.t)) return 'unknown op type';
  if (typeof op.id !== 'string' || op.id.length < 4 || op.id.length > 40) return 'bad id';
  const layer = layers.find((l) => l.id === op.layer);
  if (!layer) return 'layer not found';
  if (layer.locked) return 'layer is locked';
  if (op.pts !== undefined) {
    if (!Array.isArray(op.pts) || op.pts.length > L.maxPts) return 'too many points';
    for (let i = 0; i < op.pts.length; i++) if (!isNum(op.pts[i]) || Math.abs(op.pts[i]) > 1e6) return 'bad point';
  }
  if (op.bb !== undefined) {
    if (!Array.isArray(op.bb) || op.bb.length !== 4 || !op.bb.every(isNum)) return 'bad bbox';
    if (op.bb[2] - op.bb[0] > 40000 || op.bb[3] - op.bb[1] > 40000) return 'op too large';
  } else if (op.t !== 'clear') return 'missing bbox';
  if (op.blend !== undefined && !BLENDS.has(op.blend)) return 'bad blend';
  if (op.size !== undefined && (!isNum(op.size) || op.size <= 0 || op.size > 2000)) return 'bad size';
  if (op.alpha !== undefined && (!isNum(op.alpha) || op.alpha < 0 || op.alpha > 1)) return 'bad opacity';
  if ((op.t === 'fill' || op.t === 'image') && typeof op.mask !== 'string' && typeof op.src !== 'string') return 'missing image';
  if (op.mask && (typeof op.mask !== 'string' || !op.mask.startsWith('data:image/'))) return 'bad mask';
  if (op.src && (typeof op.src !== 'string' || !op.src.startsWith('data:image/'))) return 'bad image';
  return null;
}

// ---- activity feed wording ------------------------------------------------
const FEED_WORDS = {
  stroke: { pattern: 'painted a pattern', texture: 'added a texture brush', organic: 'grew some organic forms',
    pixel: 'placed some pixels', basic: 'drew a stroke', eraser: 'erased something' },
  shape: 'added a geometric shape', gen: 'generated', fill: 'filled an area', clear: 'cleared a layer', image: 'placed an image',
};
export function feedText(name, op) {
  if (op.t === 'stroke') return `${name} ${FEED_WORDS.stroke[op.cat] || 'drew a stroke'}${op.sym && op.sym.m && op.sym.m !== 'none' ? ' with symmetry' : ''}.`;
  if (op.t === 'gen') return `${name} generated ${/^[aeiou]/i.test(op.kind || '') ? 'an' : 'a'} ${op.kind || 'texture'}.`;
  if (op.t === 'shape') return `${name} added ${op.kind === 'line' || op.kind === 'curve' ? 'a ' + op.kind : 'a geometric shape'}.`;
  return `${name} ${FEED_WORDS[op.t] || 'made a mark'}.`;
}

export function newLayer(name) {
  return { id: 'L' + rid(6), name, visible: true, opacity: 1, blend: 'source-over', locked: false };
}
