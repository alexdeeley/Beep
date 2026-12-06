// studio.deeley.org — application wiring: directory, studio, input, collaboration, export.
import { el, $, $$, clamp, uid, friendlyName, makeCanvas, PALETTES, hash32, rng, isTouch, lum, hexToRgb } from './util.js';
import { Engine, opBBox, symMatrices, symBBox, TILE, PAPER, drawOpCore } from './engine.js';
import { BRUSHES, tracePath, PIXEL_PATTERNS } from './brushes.js';
import { SHAPES, shapeInput, renderShape } from './shapes.js';
import { GENS, GEN_OPTIONS, genTile, renderGen } from './gens.js';
import { CATS, TOOLS, toolById, defaultSettings, toolPreview } from './tools.js';
import { buildColorPanel, patternOpts } from './colorui.js';
import { Net, strip, idb } from './net.js';

// ================================================================ state
const LS = 'studio.deeley.v1';
const saved = (() => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; } })();
const S = {
  name: saved.name || '', cid: saved.cid || uid('c'),
  colors: saved.colors || { a: '#141418', b: '#ff3d8b', sel: 'a' },
  recents: saved.recents || ['#141418', '#ff3d8b', '#3b7bff', '#ffe14d', '#f4f2ec', '#3dffb0'],
  saved: saved.savedPalettes || {}, work: saved.work || [], randomPal: null,
  activePalette: null, useB: !!saved.useB,
  paintMode: saved.paintMode || 'solid',
  gradient: saved.gradient || { type: 'linear', stops: ['#ff3d8b', '#3b7bff', '#ffe14d'], angle: 0, glen: 600, sel: null },
  pattern: saved.pattern || { name: 'dstripes', scale: 22, spacing: 0.45, rot: 0, density: 0.5, anchor: 'world', seed: 7 },
  texture: saved.texture || { name: 'marble', scale: 1, intensity: 0.75, detail: 0.5, rot: 0 },
  genPaint: saved.genPaint || { gen: 'marble', scale: 1, seed: 42, params: { rand: 0.5, complex: 0.5, scale: 1, dens: 0.5 } },
  tool: saved.tool && toolById[saved.tool] ? saved.tool : 'pencil',
  settings: saved.settings || {},
  sym: { m: 'none', n: 8, cx: 0, cy: 0, a: 15, s: 0.92 },
  pixel: saved.pixel || { grid: 8, show: true },
  recentRooms: saved.recentRooms || [], showFeed: saved.showFeed !== false,
  layer: null,
};
S.gradient.sel = null;
S.activePalette = S.work.length ? S.work : PALETTES.Riso;
function persist() {
  try { localStorage.setItem(LS, JSON.stringify({ name: S.name, cid: S.cid, colors: S.colors, recents: S.recents, savedPalettes: S.saved, work: S.work, useB: S.useB, paintMode: S.paintMode,
    gradient: { ...S.gradient, _refresh: undefined }, pattern: S.pattern, texture: S.texture, genPaint: S.genPaint, tool: S.tool, settings: S.settings, pixel: S.pixel, recentRooms: S.recentRooms, showFeed: S.showFeed })); } catch { }
}
let persistT; const persistSoon = () => { clearTimeout(persistT); persistT = setTimeout(persist, 400); };
addEventListener('pagehide', persist);
const tool = () => toolById[S.tool];
const ts = (id = S.tool) => { const t = toolById[id]; const d = defaultSettings(t); S.settings[id] = { ...d, ...(S.settings[id] || {}), gen: { ...d.gen, ...((S.settings[id] || {}).gen || {}) } }; return S.settings[id]; };
S.getAlpha = () => ts().alpha; S.setAlpha = (v) => { ts().alpha = v; syncQuick(); persistSoon(); };

const net = new Net();
const engine = new Engine();
let me = { id: null, name: S.name, color: '#ff3d8b' };
let room = null; // {id,name}
let layersMeta = [], trashMeta = [], peers = [], undoStack = [], redoStack = [];
let unread = 0;

// ================================================================ helpers
function toast(text, err) {
  const t = el('div', { class: 'toast' + (err ? ' err' : '') }, text); $('#toasts').append(t);
  while ($('#toasts').children.length > 4) $('#toasts').firstChild.remove();
  setTimeout(() => { t.style.transition = 'opacity .4s'; t.style.opacity = 0; setTimeout(() => t.remove(), 450); }, err ? 4500 : 3200);
}
function modal(title, body, actions) {
  return new Promise((res) => {
    const bg = el('div', { class: 'modal-bg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
    const close = (v) => { bg.remove(); res(v); };
    const box = el('div', { class: 'modal' }, el('h2', {}, title), ...(Array.isArray(body) ? body : [body]),
      el('div', { class: 'actions' }, ...actions.map(([label, val, cls]) => el('button', { class: 'btn ' + (cls || ''), onclick: () => close(typeof val === 'function' ? val() : val) }, label))));
    bg.addEventListener('click', (e) => { if (e.target === bg) close(null); });
    bg.append(box); document.body.append(bg); const f = box.querySelector('input,button.primary'); if (f) setTimeout(() => f.focus(), 30);
  });
}
const confirmBox = (title, text, yes = 'Yes', danger = true) => modal(title, el('p', {}, text), [['Cancel', false], [yes, true, danger ? 'danger' : 'primary']]);
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'; };
const download = (blobOrUrl, name) => { const a = el('a', { href: typeof blobOrUrl === 'string' ? blobOrUrl : URL.createObjectURL(blobOrUrl), download: name }); document.body.append(a); a.click(); setTimeout(() => { a.remove(); if (typeof blobOrUrl !== 'string') URL.revokeObjectURL(a.href); }, 1000); };
const fileSafe = (s) => s.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim().replace(/\s+/g, ' ') || 'studio';

// ================================================================ identity
async function ensureName() {
  if (S.name) return;
  const suggestion = friendlyName();
  const inp = el('input', { type: 'text', value: '', placeholder: suggestion, maxlength: 24, 'aria-label': 'Display name' });
  const v = await modal('Welcome to the studio', [el('p', {}, 'What should other artists see next to your cursor? No account needed — you can change this any time.'), inp],
    [['Stay anonymous', () => suggestion], ['Enter the studio', () => inp.value.trim() || suggestion, 'primary']]);
  S.name = (v || suggestion).slice(0, 24); persist();
}
async function renameMe() {
  const inp = el('input', { type: 'text', value: S.name, maxlength: 24, 'aria-label': 'Display name' });
  const v = await modal('Your display name', [inp], [['Random name', () => friendlyName()], ['Cancel', null], ['Save', () => inp.value.trim(), 'primary']]);
  if (!v) return; S.name = v.slice(0, 24); persist(); net.hello(S.name, S.cid); net.send({ type: 'rename', name: S.name }); renderMe();
}
function renderMe() { $('#meName').textContent = S.name; $('#meSwatch').style.background = me.color; }

// ================================================================ routing
function route() {
  const m = location.pathname.match(/^\/room\/([^/]+)/);
  if (m) enterRoom(decodeURIComponent(m[1])); else showDirectory();
}
addEventListener('popstate', route);
function go(path) { history.pushState({}, '', path); route(); }

// ================================================================ directory
let dirRooms = [];
function showDirectory() {
  if (room) leaveRoom();
  document.title = 'studio · deeley.org';
  $('#studio').classList.add('hidden'); $('#flyout').classList.add('hidden'); $('#directory').classList.remove('hidden');
  net.dir(true); renderMe(); renderDirectory(); renderRecent();
}
function placeholderArt(id, w = 300, h = 200) {
  const c = makeCanvas(w, h), g = c.getContext('2d'), r = rng(hash32(...[...id].map(ch => ch.charCodeAt(0))));
  g.fillStyle = PAPER; g.fillRect(0, 0, w, h);
  const pals = Object.values(PALETTES), kinds = ['topo', 'halftone', 'truchet', 'mandala', 'flow', 'pattern'];
  renderGen(g, { kind: r.pick(kinds), bb: [0, 0, w, h], params: { rand: r(), complex: 0.3 + r() * 0.4, scale: 0.35, dens: 0.5 }, pal: r.pick(pals), seed: (r() * 1e9) | 0 });
  g.fillStyle = 'rgba(244,242,236,.35)'; g.fillRect(0, 0, w, h);
  return c;
}
const phCache = new Map();
function renderDirectory() {
  const grid = $('#roomGrid'); grid.innerHTML = '';
  const nameIn = el('input', { type: 'text', placeholder: 'Name your room…', maxlength: 40, 'aria-label': 'New room name' });
  const create = () => { const n = nameIn.value.trim(); if (n.length < 2) { nameIn.focus(); return toast('Give your room a name (2+ characters).'); } net.send({ type: 'create', name: n }); };
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
  grid.append(el('article', { class: 'card new' }, el('div', { class: 'body' }, el('h3', {}, 'Start a new room'), el('div', { class: 'sub' }, 'Just a name. It stays open for everyone, even after you leave.'), nameIn, el('button', { class: 'btn pink enter', onclick: create }, 'CREATE ROOM'))));
  for (const r of dirRooms) {
    let art;
    if (r.thumb) art = el('img', { src: r.thumb, alt: 'Live preview of ' + r.name, loading: 'lazy' });
    else { if (!phCache.has(r.id)) phCache.set(r.id, placeholderArt(r.id)); art = phCache.get(r.id).cloneNode(); art.getContext('2d').drawImage(phCache.get(r.id), 0, 0); }
    const enter = () => go('/room/' + encodeURIComponent(r.id));
    grid.append(el('article', { class: 'card' },
      el('button', { class: 'thumb', onclick: enter, 'aria-label': 'Enter ' + r.name }, art, el('span', { class: 'count' }, el('span', { class: 'dot' + (r.count ? ' live' : '') }), r.count ? `${r.count} creating` : 'quiet')),
      el('div', { class: 'body' }, el('h3', {}, r.name), el('div', { class: 'sub' }, r.ops ? `${r.ops.toLocaleString()} marks · ${ago(r.updated)}` : 'A fresh, empty canvas'),
        el('button', { class: 'btn primary enter', onclick: enter }, 'ENTER STUDIO'))));
  }
}
function renderRecent() {
  const ids = S.recentRooms.filter(x => dirRooms.length === 0 || dirRooms.some(r => r.id === x.id)).slice(0, 8);
  $('#recentWrap').classList.toggle('hidden', !ids.length); const c = $('#recentChips'); c.innerHTML = '';
  for (const r of ids) c.append(el('button', { class: 'btn', onclick: () => go('/room/' + encodeURIComponent(r.id)) }, r.name));
}
net.on('dir', (m) => {
  dirRooms = m.rooms; const n = m.creating || 0;
  $('#globalCount').textContent = n === 1 ? '1 person creating now' : `${n} people creating now`; $('#globalDot').classList.toggle('live', n > 0);
  if (!$('#directory').classList.contains('hidden')) {
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#roomGrid')) { // don't steal focus: update counts in place
      return; }
    renderDirectory(); renderRecent();
  }
});
net.on('created', (m) => go('/room/' + encodeURIComponent(m.id)));
$('#renameBtn').onclick = renameMe;
$('#galleryBtn').onclick = openGallery;

// ================================================================ studio setup
const stage = $('#stage'), view = $('#view'), overlay = $('#overlay'), vg = view.getContext('2d'), og = overlay.getContext('2d');
let W = 1, H = 1, dpr = 1;
const cam = { x: -400, y: -300, z: 1 };
let needDraw = true;
function resize() {
  const r = stage.getBoundingClientRect(); W = Math.max(1, r.width); H = Math.max(1, r.height); dpr = Math.min(3, devicePixelRatio || 1);
  for (const c of [view, overlay]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  if (live) live.canvas = null; for (const p of remote.values()) p.canvas = null; needDraw = true;
}
new ResizeObserver(resize).observe(stage);
const toWorld = (sx, sy) => [cam.x + sx / cam.z, cam.y + sy / cam.z];
const toScreen = (wx, wy) => [(wx - cam.x) * cam.z, (wy - cam.y) * cam.z];
function zoomAt(f, sx = W / 2, sy = H / 2) {
  const [wx, wy] = toWorld(sx, sy); cam.z = clamp(cam.z * f, 0.05, 32); cam.x = wx - sx / cam.z; cam.y = wy - sy / cam.z; camChanged();
}
function camChanged() { needDraw = true; $('#zoomLabel').textContent = Math.round(cam.z * 100) + '%'; positionCursors(); positionSymHandle(); if (room) try { sessionStorage.setItem('cam:' + room.id, JSON.stringify(cam)); } catch { } }
function fitContent() {
  const b = engine.contentBounds(); if (!b) { cam.z = isTouch() ? 0.7 : 1; cam.x = -W / 2 / cam.z; cam.y = -H / 2 / cam.z; return camChanged(); }
  const pad = 40, z = clamp(Math.min((W - pad * 2) / (b[2] - b[0]), (H - pad * 2) / (b[3] - b[1])), 0.05, 4);
  cam.z = z; cam.x = (b[0] + b[2]) / 2 - W / 2 / z; cam.y = (b[1] + b[3]) / 2 - H / 2 / z; camChanged();
}

// ================================================================ enter / leave room
async function enterRoom(id) {
  await ensureName();
  net.hello(S.name, S.cid);
  net.dir(false);
  $('#directory').classList.add('hidden'); $('#studio').classList.remove('hidden');
  if (room && room.id === id) return;
  room = { id, name: id }; layersMeta = []; peers = []; undoStack = []; redoStack = []; remote.clear(); $('#cursors').innerHTML = '';
  engine.reset(); live = null; curve = null; $('#curveHint').classList.add('hidden');
  $('#roomTitle').textContent = '…'; $('#loading').classList.remove('hidden'); $('#loadingText').textContent = 'Opening studio…'; $('#loadingBar').style.width = '0%';
  needFit = true; try { const c = JSON.parse(sessionStorage.getItem('cam:' + id)); if (c && c.z > 0) { Object.assign(cam, c); needFit = false; } } catch { }
  resize();
  // local recovery: show the cached copy instantly while the server streams the real state
  const cached = await idb.get('rooms', id);
  if (cached && room && room.id === id && !joinedState) { applyLayers(cached.layers, []); for (const op of cached.ops) engine.add(op); if (needFit) fitContent(); }
  joinedState = false; net.join(id);
  buildRail(); selectTool(S.tool, true); renderToolPanel(); renderLayers(); renderPeople();
}
let joinedState = false, needFit = true;
function leaveRoom() {
  if (!room) return; uploadThumb(true); saveCache(); net.leave(); room = null; live = null; remote.clear();
  $('#cursors').innerHTML = ''; document.body.classList.remove('viewmode'); $('#exitView') && $('#exitView').remove();
}
$('#backBtn').onclick = () => go('/');

// ================================================================ net handlers (room)
let expected = 0, received = 0;
net.on('welcome', (m) => { me = m.you; renderMe(); });
net.on('status', (s) => { $('#connDot').classList.toggle('live', s === 'online'); $('#connText').textContent = s === 'online' ? 'connected' : 'reconnecting…'; if (s !== 'online' && room) toast('Connection lost — your marks are kept and will sync when you reconnect.'); });
net.on('state', (m) => {
  if (!room || m.room.id !== room.id) return;
  joinedState = true; room = m.room; $('#roomTitle').textContent = room.name; document.title = room.name + ' · studio';
  S.recentRooms = [{ id: room.id, name: room.name }, ...S.recentRooms.filter(r => r.id !== room.id)].slice(0, 12); persistSoon();
  engine.reset(); applyLayers(m.layers, m.trash); peers = m.peers; expected = m.total; received = 0;
  $('#chatLog') && ($('#chatLog').innerHTML = ''); for (const c of m.chat) addChat(c, true); feedList = m.feed.slice(); renderPeople();
  $('#loading').classList.toggle('hidden', expected === 0);
});
net.on('resync', (m) => { if (!room) return; engine.reset(); applyLayers(m.layers, m.trash); expected = m.total; received = 0; $('#loading').classList.toggle('hidden', expected === 0); $('#loadingText').textContent = 'Updating layers…'; });
net.on('ops', (m) => { if (!room) return; for (const op of m.ops) engine.add(op); received += m.ops.length; });
net.on('ready', async () => {
  if (!room) return;
  if (needFit) { fitContent(); needFit = false; } else camChanged();
  // undo history survives reloads: rebuild it from your own live ops
  undoStack = engine.ops.filter(o => o.by === S.cid && !o.dead && o.t !== 'clear').map(o => o.id).slice(-200); redoStack = [];
  // resend anything that never reached the server (from this session or a previous one)
  const pend = net.outbox.size ? [...net.outbox.values()] : ((await idb.get('pending', room.id)) || []);
  for (const op of pend) { if (!engine.byId.has(op.id) && layersMeta.some(l => l.id === op.layer)) { engine.add({ ...op, seq: undefined }, true); net.sendOp(op); undoStack.push(op.id); } }
  updateUndoButtons(); saveCacheSoon();
});
engine.onProgress = (left) => {
  const total = expected || 1, done = clamp(received - left, 0, total);
  if (left > 0 && expected > 50) { $('#loading').classList.remove('hidden'); $('#loadingText').textContent = `Painting ${done.toLocaleString()} of ${total.toLocaleString()} marks`; $('#loadingBar').style.width = (done / total * 100) + '%'; }
  else if (left === 0) $('#loading').classList.add('hidden');
};
net.on('op', (m) => { if (!room) return; engine.add(m.op); dropLiveById(m.op.id); saveCacheSoon(); });
net.on('ack', (m) => { if (m.seq != null) engine.confirm(m.id, m.seq); savePendingSoon(); saveCacheSoon(); });
net.on('nack', (m) => { if (m.id) { engine.remove(m.id); undoStack = undoStack.filter(x => x !== m.id); updateUndoButtons(); } toast(m.msg || 'That mark could not be saved.', true); savePendingSoon(); });
net.on('kill', (m) => { engine.kill(m.id); saveCacheSoon(); });
net.on('revive', (m) => { engine.revive(m.op); saveCacheSoon(); });
net.on('layers', (m) => { applyLayers(m.layers, m.trash); });
net.on('layerCreated', (m) => { S.layer = m.id; renderLayers(); });
net.on('peers', (m) => { peers = m.peers; renderPeople(); for (const id of [...remote.keys()]) if (!peers.some(p => p.id === id)) { const r = remote.get(id); r.el && r.el.remove(); remote.delete(id); } });
net.on('cursor', onRemoteCursor);
net.on('chat', (m) => { addChat(m.item); });
net.on('feed', (m) => { feedList.push(m.item); if (feedList.length > 60) feedList.shift(); renderFeed(); if (S.showFeed && !m.item.text.startsWith(S.name + ' ')) toast(m.item.text); });
net.on('error', (m) => toast(m.msg, true));
net.on('nojoin', (m) => { toast(m.msg, true); go('/'); });

function applyLayers(list, trash) {
  layersMeta = list; trashMeta = trash || []; engine.setLayers(list);
  if (!list.some(l => l.id === S.layer)) S.layer = list[list.length - 1] && list[list.length - 1].id;
  renderLayers(); updateStatus();
}

// ---- local caches
let cacheT, pendT;
function saveCache() { if (!room || !joinedState) return; idb.put('rooms', room.id, { layers: layersMeta, ops: engine.ops.filter(o => !o.dead && o.seq != null).map(strip), t: Date.now() }); }
const saveCacheSoon = () => { clearTimeout(cacheT); cacheT = setTimeout(saveCache, 8000); };
const savePendingSoon = () => { clearTimeout(pendT); pendT = setTimeout(() => { if (room) idb.put('pending', room.id, [...net.outbox.values()].map(strip)); }, 300); };

// ================================================================ rail / tools
function buildRail() {
  const rail = $('#rail'); rail.innerHTML = '';
  for (const [k, label, icon] of CATS) {
    const b = el('button', { class: 'cat-btn', 'data-cat': k, 'aria-label': label + ' tools', title: label, html: icon + `<span>${label}</span>` });
    b.onclick = () => openFlyout(k); rail.append(b);
  }
  const swA = el('button', { class: 'a', 'aria-label': 'Colour A', onclick: () => openTab('color') }), swB = el('button', { class: 'b', 'aria-label': 'Colour B', onclick: () => { S.colors.sel = 'b'; openTab('color'); colorUI && colorUI.sync(); } });
  rail.append(el('div', { class: 'rail-current' }, el('div', { class: 'swatches' }, swB, swA)));
  syncSwatches();
}
function syncSwatches() {
  const a = $('#rail .swatches .a'), b = $('#rail .swatches .b'); if (a) { a.style.background = S.colors.a; b.style.background = S.colors.b; }
  $('#mColorSw').style.background = S.colors.a;
}
let flyCat = null;
const previewCache = new Map();
function openFlyout(cat) {
  if (flyCat === cat && !$('#flyout').classList.contains('hidden')) return closeFlyout();
  flyCat = cat; const fly = $('#flyout'); fly.classList.remove('hidden'); closeSheet();
  $$('.cat-btn').forEach(b => b.classList.toggle('open', b.dataset.cat === cat));
  $('#flyTitle').textContent = CATS.find(c => c[0] === cat)[1];
  const cats = $('#flyCats'); cats.innerHTML = '';
  for (const [k, l] of CATS) cats.append(el('button', { class: k === cat ? 'on' : '', onclick: () => openFlyout(k) }, l));
  const box = $('#flyTools'); box.innerHTML = '';
  const list = TOOLS.filter(t => t.cat === cat);
  for (const t of list) {
    const key = t.id + (t.paint === 'pattern' ? S.pattern.name : '');
    if (!previewCache.has(key)) previewCache.set(key, toolPreview(t, S));
    const cv = previewCache.get(key), c2 = makeCanvas(cv.width, cv.height); c2.getContext('2d').drawImage(cv, 0, 0);
    box.append(el('button', { class: 'tool-tile' + (t.id === S.tool ? ' active' : ''), 'aria-label': t.name, onclick: () => { selectTool(t.id); closeFlyout(); } }, c2, el('span', {}, t.name)));
  }
  if (cat === 'pattern') { box.append(el('div', { class: 'flyout-sub' }, 'Choose a pattern')); const host = el('div', { style: { gridColumn: '1/-1' } }); host.append(patternOpts(S, (what) => { if (what === 'pattern') { persistSoon(); refreshPatternPreviews(); } }, mkSlider)); box.append(host); }
  if (cat === 'geometry') box.append(el('div', { class: 'flyout-sub' }, 'Tip: combine any tool with symmetry (top bar) for mandalas'));
}
function refreshPatternPreviews() { for (const k of [...previewCache.keys()]) if (k.startsWith('pat')) previewCache.delete(k); $$('#flyTools .tool-tile').forEach((b, i) => { const t = TOOLS.filter(t => t.cat === flyCat)[i]; if (t && t.paint === 'pattern') { const cv = toolPreview(t, S); b.querySelector('canvas').getContext('2d').drawImage(cv, 0, 0); } }); }
function closeFlyout() { $('#flyout').classList.add('hidden'); flyCat = null; $$('.cat-btn').forEach(b => b.classList.remove('open')); }
$('#flyClose').onclick = closeFlyout;
function selectTool(id, quiet) {
  if (curve) finishCurve(false);
  S.tool = id; const t = tool(); ts(); if (t.kind !== 'picker') lastPaintTool = id;
  $$('.cat-btn').forEach(b => b.classList.toggle('active', b.dataset.cat === t.cat));
  $('#mToolName').textContent = t.name.length > 10 ? t.name.split(' ')[0] : t.name;
  if (!quiet) { renderToolPanel(); persistSoon(); }
  syncQuick(); updateStatus(); needDraw = true;
  view.style.cursor = t.kind === 'picker' ? 'copy' : t.kind === 'fill' ? 'cell' : 'crosshair';
}

// ================================================================ side panel
function openTab(name) {
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name)); $$('.panel').forEach(p => p.classList.toggle('on', p.id === 'p-' + name));
  if (name === 'people') { unread = 0; $('#chatBadge').classList.add('hidden'); }
  if (isMobile()) { $('#side').classList.add('open'); closeFlyout(); }
  $$('#mbar button').forEach(b => b.classList.remove('on')); const mb = { color: '#mColor', tool: '#mTool', layers: '#mLayers', people: '#mPeople' }[name]; if (mb && isMobile()) $(mb).classList.add('on');
  if (name === 'layers') renderLayers();
}
$$('.tabs button').forEach(b => b.onclick = () => openTab(b.dataset.tab));
const isMobile = () => matchMedia('(max-width: 900px), (pointer: coarse) and (max-width: 1100px)').matches;
function closeSheet() { $('#side').classList.remove('open'); $$('#mbar button').forEach(b => b.classList.remove('on')); }
const sheetToggle = (name) => () => { const open = $('#side').classList.contains('open') && $('#p-' + name).classList.contains('on'); if (open) closeSheet(); else openTab(name); };
$('#mColor').onclick = sheetToggle('color'); $('#mTool').onclick = sheetToggle('tool'); $('#mLayers').onclick = sheetToggle('layers'); $('#mPeople').onclick = sheetToggle('people');
$('#mTools').onclick = () => { if (!$('#flyout').classList.contains('hidden')) closeFlyout(); else openFlyout(tool().cat); };
// swipe down on the sheet grabber closes it
{ let y0 = null; $('#side .grab').addEventListener('pointerdown', (e) => { y0 = e.clientY; }); addEventListener('pointerup', (e) => { if (y0 != null && e.clientY - y0 > 40) closeSheet(); y0 = null; }); }

// ---- colour
let colorUI = null;
function buildColor() {
  colorUI = buildColorPanel($('#p-color'), S, (what) => { syncSwatches(); persistSoon(); if (what === 'paint' || what === 'pattern') previewCache.clear(); needDraw = true; });
}

// ---- tool settings
function mkSlider(label, get, set, min, max, step = 1, fmt = (v) => v) {
  const out = el('output', {}, fmt(get())), inp = el('input', { type: 'range', min, max, step, value: get(), 'aria-label': label });
  inp.addEventListener('input', () => { set(+inp.value); out.textContent = fmt(+inp.value); persistSoon(); syncQuick(); }); return el('div', { class: 'slider' }, el('label', {}, label), inp, out);
}
function mkToggle(label, get, set) { return el('label', { class: 'toggle' }, label, el('input', { type: 'checkbox', checked: !!get(), onchange: (e) => { set(e.target.checked); persistSoon(); needDraw = true; } })); }
function mkSeg(options, get, set) { const s = el('div', { class: 'seg' }); for (const [k, l] of options) s.append(el('button', { class: get() === k ? 'on' : '', onclick: (e) => { set(k); [...s.children].forEach(b => b.classList.toggle('on', b === e.currentTarget)); persistSoon(); needDraw = true; } }, l)); return s; }
const BLENDS = [['source-over', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['difference', 'Difference'], ['exclusion', 'Exclusion'], ['lighter', 'Additive'], ['darken', 'Darken'], ['lighten', 'Lighten'], ['color-dodge', 'Colour dodge'], ['color-burn', 'Colour burn'], ['soft-light', 'Soft light'], ['hard-light', 'Hard light'], ['hue', 'Hue'], ['color', 'Colour']];
function mkBlend(get, set) { const s = el('select', { 'aria-label': 'Blend mode', onchange: () => { set(s.value); persistSoon(); } }); for (const [k, l] of BLENDS) s.append(el('option', { value: k, selected: get() === k }, l)); return el('div', { class: 'row' }, el('label', {}, 'Blend'), s); }

function renderToolPanel() {
  const p = $('#p-tool'); if (!p) return; p.innerHTML = '';
  const t = tool(), s = ts(), b = t.brush ? BRUSHES[t.brush] : null;
  const g = (title, ...kids) => el('div', { class: 'group' }, el('h4', {}, title), ...kids);
  p.append(el('div', { class: 'row', style: { marginTop: 0 } }, el('div', { style: { fontSize: '22px', fontWeight: 700 } }, t.name), el('button', { class: 'btn small', style: { marginLeft: 'auto' }, onclick: () => { S.settings[t.id] = defaultSettings(t); renderToolPanel(); syncQuick(); persistSoon(); } }, 'Reset')));
  const pct = (v) => Math.round(v) + '%';
  if (t.kind === 'brush') {
    const kids = [];
    if (b.pixel) kids.push(mkSlider(t.brush === 'px1' ? 'Pixel size' : 'Brush (cells)', () => t.brush === 'px1' ? S.pixel.grid : s.cells, v => t.brush === 'px1' ? (S.pixel.grid = v) : (s.cells = v), 1, t.brush === 'px1' ? 64 : 16, 1, v => v + (t.brush === 'px1' ? 'px' : '')));
    else kids.push(mkSlider('Size', () => s.size, v => s.size = v, 1, 400, 1, v => v + 'px'));
    kids.push(mkSlider('Opacity', () => s.alpha * 100, v => s.alpha = v / 100, 2, 100, 1, pct));
    if (['soft', 'eraser', 'noise', 'concrete', 'marble', 'wood', 'fabric', 'cellular', 'metallic', 'clouds'].includes(t.brush)) kids.push(mkSlider('Hardness', () => s.hard * 100, v => s.hard = v / 100, 0, 100, 1, pct));
    if (b.kind === 'dab' && !b.pixel) kids.push(mkSlider('Spacing', () => s.spacing * 100, v => s.spacing = v / 100, 3, 300, 1, pct));
    if (!b.pixel) kids.push(mkSlider('Smoothing', () => s.smooth * 100, v => s.smooth = v / 100, 0, 95, 1, pct));
    if (!b.pixel && t.cat !== 'pattern') kids.push(mkToggle('Pen pressure changes size', () => s.pr, v => s.pr = v));
    kids.push(mkBlend(() => s.blend, v => s.blend = v));
    p.append(g('Brush', ...kids));
    if (t.cat === 'texture' || t.cat === 'organic' || ['spray', 'air', 'pxspray'].includes(t.brush)) {
      p.append(g(t.cat === 'organic' ? 'Form' : 'Texture',
        mkSlider(t.cat === 'organic' ? 'Complexity' : 'Density', () => s.dens * 100, v => s.dens = v / 100, 0, 100, 1, pct),
        mkSlider('Randomness', () => s.jit * 100, v => s.jit = v / 100, 0, 100, 1, pct),
        mkSlider('Scale', () => s.scale, v => s.scale = v, 0.2, 4, 0.05, v => v.toFixed(2) + '×'),
        mkSlider('Rotation', () => s.rot, v => s.rot = v, 0, 360, 1, v => v + '°'),
        BRUSHES[t.brush].tex ? mkSlider('Intensity', () => s.intensity * 100, v => s.intensity = v / 100, 0, 100, 1, pct) : null));
    }
    if (b.pixel) p.append(pixelGroup(t, s));
  }
  if (t.kind === 'shape') {
    const k = t.shape, kids = [];
    if (!k.startsWith('px')) kids.push(mkSlider('Line width', () => s.size, v => s.size = v, 0.5, 120, 0.5, v => v + 'px'));
    kids.push(mkSlider('Opacity', () => s.alpha * 100, v => s.alpha = v / 100, 2, 100, 1, pct));
    const nLabel = { polygon: 'Sides', star: 'Points', nested: 'Circles', spiral: 'Turns', polyrep: 'Repeats', recsq: 'Depth', sierpinski: 'Depth', koch: 'Depth', rose: 'Petals', spiro: 'Loops', radial: 'Rays', fractree: 'Depth' }[k];
    if (nLabel) kids.push(mkSlider(nLabel, () => s.n, v => s.n = v, k === 'koch' ? 0 : 1, k === 'polygon' || k === 'star' ? 24 : k === 'sierpinski' ? 7 : k === 'koch' ? 5 : 16, 1));
    if (['ellipse', 'polygon', 'star', 'koch', 'rose', 'sierpinski', 'curve', 'pxrect', 'pxcircle', 'freeform'].includes(k)) kids.push(mkToggle('Filled', () => s.fill, v => s.fill = v));
    if (!k.startsWith('px') && !['frect', 'fcircle', 'freeform'].includes(k)) kids.push(mkToggle('Dashed line', () => s.dash, v => s.dash = v));
    kids.push(mkBlend(() => s.blend, v => s.blend = v));
    kids.push(el('p', { style: { color: 'var(--mute)', fontSize: '14.5px', margin: '8px 0 0' } }, shapeInput(k) === 'click' ? 'Tap to place points, then press Done (or Enter / double-click).' : shapeInput(k) === 'lasso' ? 'Draw around an area to fill it.' : shapeInput(k) === 'radius' ? 'Drag out from the centre. Hold Shift to snap the angle.' : 'Drag to draw. Hold Shift to constrain.'));
    p.append(g('Shape', ...kids));
    if (k.startsWith('px')) p.append(pixelGroup(t, s));
  }
  if (t.kind === 'fill') {
    p.append(g('Fill', mkSlider('Tolerance', () => s.tol, v => s.tol = v, 0, 160, 1), mkSlider('Opacity', () => s.alpha * 100, v => s.alpha = v / 100, 2, 100, 1, pct),
      el('div', { class: 'row' }, el('label', {}, 'Look at'), mkSeg([['all', 'All layers'], ['layer', 'This layer']], () => s.sample, v => s.sample = v)),
      el('p', { style: { color: 'var(--mute)', fontSize: '14.5px', margin: '8px 0 0' } }, 'Fills the enclosed area you can see on screen. Uses the current paint (solid, gradient, pattern, texture or generator).')));
    if (t.pixel) p.append(pixelGroup(t, s));
  }
  if (t.kind === 'picker') p.append(g('Colour picker', el('p', { style: { color: 'var(--mute)' } }, 'Tap anywhere on the artwork to pick up its colour. On desktop you can also Alt-click with any tool.')));
  if (t.kind === 'gen') p.append(genGroup(t, s));
  if (t.cat === 'pattern' || (S.paintMode === 'pattern' && t.kind !== 'gen' && t.kind !== 'picker')) p.append(g('Pattern', patternOpts(S, () => { persistSoon(); refreshPatternPreviews(); }, mkSlider)));
  if (t.kind === 'brush' || t.kind === 'shape') p.append(symGroup());
}
function pixelGroup(t, s) {
  const kids = [mkSlider('Grid size', () => S.pixel.grid, v => { S.pixel.grid = v; needDraw = true; }, 1, 64, 1, v => v + 'px'), mkToggle('Show pixel grid', () => S.pixel.show, v => S.pixel.show = v)];
  if (t.brush === 'pxpat') { const sel = el('select', { 'aria-label': 'Pixel pattern', onchange: () => { s.ppat = sel.value; persistSoon(); } }); for (const k of PIXEL_PATTERNS) sel.append(el('option', { value: k, selected: s.ppat === k }, k)); kids.push(el('div', { class: 'row' }, el('label', {}, 'Pattern'), sel), el('p', { style: { color: 'var(--mute)', fontSize: '14px', margin: 0 } }, 'Uses colour A, and colour B for gaps when "Use B" is on in Colour.')); }
  return el('div', { class: 'group' }, el('h4', {}, 'Pixel grid'), ...kids, el('p', { style: { color: 'var(--mute)', fontSize: '14px', margin: '6px 0 0' } }, 'Pixels snap to the grid with crisp, unsmoothed edges.'));
}
function genGroup(t, s) {
  const G = s.gen, opts = GEN_OPTIONS[t.gen];
  const kids = [];
  if (opts) { const sel = el('select', { 'aria-label': 'Type', onchange: () => { G.type = sel.value; persistSoon(); } }); for (const k of opts.type) sel.append(el('option', { value: k, selected: (G.type || opts.type[0]) === k }, k)); kids.push(el('div', { class: 'row' }, el('label', {}, 'Type'), sel)); }
  kids.push(mkSlider('Randomness', () => G.rand * 100, v => G.rand = v / 100, 0, 100, 1, v => v + '%'), mkSlider('Complexity', () => G.complex * 100, v => G.complex = v / 100, 0, 100, 1, v => v + '%'),
    mkSlider('Scale', () => G.scale, v => G.scale = v, 0.2, 4, 0.05, v => v.toFixed(2) + '×'), mkSlider('Density', () => G.dens * 100, v => G.dens = v / 100, 0, 100, 1, v => v + '%'));
  if (t.gen === 'mandala' || t.gen === 'kaleido') kids.push(mkSlider('Symmetry', () => G.sym || 0, v => G.sym = v, 0, 32, 1, v => v ? v + '-fold' : 'auto'));
  if (t.gen === 'halftone') kids.push(mkSlider('Angle', () => G.angle ?? 30, v => G.angle = v, 0, 90, 1, v => v + '°'));
  kids.push(mkSlider('Opacity', () => s.alpha * 100, v => s.alpha = v / 100, 2, 100, 1, v => v + '%'), mkBlend(() => s.blend, v => s.blend = v));
  const palStrip = el('div', { class: 'pal active' }, el('div', { class: 'name' }, el('span', {}, 'Colours from your active palette'), el('button', { class: 'btn small', onclick: () => openTab('color') }, 'Change')), el('div', { class: 'strip' }, ...(S.activePalette || []).map(c => el('span', { style: { background: c } }))));
  const use = el('div', { class: 'btn-grid' },
    el('button', { class: 'btn', onclick: () => { S.genPaint = { gen: t.gen, scale: 1, seed: (Math.random() * 1e9) | 0, params: { ...G } }; S.paintMode = 'gen'; buildColor(); toast('Brushes and fills now paint with this generator. Pick any brush.'); persistSoon(); } }, 'Paint with it'),
    el('button', { class: 'btn', onclick: () => { S.genPaint = { gen: t.gen, scale: 1, seed: (Math.random() * 1e9) | 0, params: { ...G } }; S.paintMode = 'gen'; buildColor(); selectTool('fill'); toast('Tap an area to fill it with this generator.'); persistSoon(); } }, 'Use as fill'));
  return el('div', {}, el('div', { class: 'group' }, el('h4', {}, 'Generator'), ...kids), el('div', { class: 'group' }, palStrip,
    el('p', { style: { color: 'var(--mute)', fontSize: '14.5px' } }, 'Drag a rectangle on the canvas to place it (tap for a default size). Each placement is a new variation.'), use));
}
function symGroup() {
  const Y = S.sym;
  return el('div', { class: 'group' }, el('h4', {}, 'Symmetry'),
    mkSeg([['none', 'Off'], ['h', 'Horizontal'], ['v', 'Vertical'], ['quad', '4-way'], ['oct', '8-way'], ['radial', 'Radial'], ['kaleido', 'Kaleidoscope'], ['free', 'Free rotation']], () => Y.m, v => setSym(v)),
    mkSlider('Copies', () => Y.n, v => { Y.n = v; needDraw = true; }, 2, 36, 1),
    mkSlider('Rotation step', () => Y.a, v => { Y.a = v; needDraw = true; }, 1, 180, 1, v => v + '°'),
    mkSlider('Scale step', () => Y.s * 100, v => { Y.s = v / 100; needDraw = true; }, 60, 110, 1, v => v + '%'),
    el('div', { class: 'row' }, el('button', { class: 'btn small', onclick: () => { centreSym(); } }, 'Centre on view'), el('span', { style: { color: 'var(--mute)', fontSize: '14px' } }, 'or drag the pink handle')));
}
function setSym(m) { const was = S.sym.m; S.sym.m = m; if (was === 'none' && m !== 'none' && !S.sym._set) centreSym(); positionSymHandle(); needDraw = true; $('#symBtn').classList.toggle('on', m !== 'none'); }
function centreSym() { const [x, y] = toWorld(W / 2, H / 2); S.sym.cx = Math.round(x); S.sym.cy = Math.round(y); S.sym._set = true; positionSymHandle(); needDraw = true; }
function positionSymHandle() { const h = $('#symHandle'); if (S.sym.m === 'none' || !room) return h.classList.add('hidden'); h.classList.remove('hidden'); const [x, y] = toScreen(S.sym.cx, S.sym.cy); h.style.left = x + 'px'; h.style.top = y + 'px'; }
{ const h = $('#symHandle'); h.addEventListener('pointerdown', (e) => { h.setPointerCapture(e.pointerId); e.stopPropagation(); });
  h.addEventListener('pointermove', (e) => { if (!h.hasPointerCapture(e.pointerId)) return; const r = stage.getBoundingClientRect(); const [x, y] = toWorld(e.clientX - r.left, e.clientY - r.top); S.sym.cx = Math.round(x); S.sym.cy = Math.round(y); positionSymHandle(); needDraw = true; }); }
$('#symBtn').onclick = (e) => {
  menu(e.currentTarget, [['Symmetry off', () => setSym('none')], ['Horizontal (mirror left/right)', () => setSym('h')], ['Vertical (mirror top/bottom)', () => setSym('v')], ['4-way', () => setSym('quad')], ['8-way', () => setSym('oct')],
    [`Radial (${S.sym.n} copies)`, () => setSym('radial')], [`Kaleidoscope (${S.sym.n})`, () => setSym('kaleido')], ['Free rotation (spiral repeats)', () => setSym('free')], null, ['Centre on current view', centreSym], ['More symmetry settings…', () => openTab('tool')]]);
};

// quick sliders (mobile)
function syncQuick() { const s = ts(), t = tool(); $('#qSize').value = (t.brush && BRUSHES[t.brush].pixel) ? s.cells * 10 : s.size; $('#qAlpha').value = Math.round(s.alpha * 100); }
$('#qSize').addEventListener('input', (e) => { const s = ts(), t = tool(); if (t.brush && BRUSHES[t.brush].pixel) s.cells = Math.max(1, Math.round(+e.target.value / 10)); else s.size = +e.target.value; persistSoon(); needDraw = true; showSizeRing(); });
$('#qAlpha').addEventListener('input', (e) => { ts().alpha = +e.target.value / 100; persistSoon(); if (colorUI) colorUI.sync(); });
let ringT; function showSizeRing() { sizeRing = Date.now(); clearTimeout(ringT); ringT = setTimeout(() => { sizeRing = 0; needDraw = true; }, 700); needDraw = true; }
let sizeRing = 0;

// ================================================================ layers panel
function renderLayers() {
  const p = $('#p-layers'); if (!p || !room) return; p.innerHTML = '';
  const list = el('div', { class: 'layer-list', role: 'listbox', 'aria-label': 'Layers' });
  for (const L of [...layersMeta].reverse()) {
    const active = L.id === S.layer, th = makeCanvas(88, 88);
    drawLayerThumb(th, L.id);
    const send = (action, extra = {}) => net.send({ type: 'layer', action, id: L.id, ...extra });
    const eye = el('button', { class: 'icon-btn', 'aria-label': (L.visible ? 'Hide ' : 'Show ') + L.name, title: L.visible ? 'Hide layer' : 'Show layer', onclick: (e) => { e.stopPropagation(); send('visible', { value: !L.visible }); },
      html: L.visible ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>' : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 3l18 18M10.6 5.1A10 10 0 0112 5c6 0 10 7 10 7a17 17 0 01-3.2 3.9M6.3 6.3C3.6 8.1 2 12 2 12s4 7 10 7a9.6 9.6 0 004.3-1"/></svg>' });
    const lock = el('button', { class: 'icon-btn' + (L.locked ? ' on' : ''), 'aria-label': (L.locked ? 'Unlock ' : 'Lock ') + L.name, title: L.locked ? 'Locked — nobody can draw here' : 'Lock layer', onclick: (e) => { e.stopPropagation(); send('lock', { value: !L.locked }); },
      html: L.locked ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/></svg>' : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 017.6-1.7"/></svg>' });
    const name = el('div', { class: 'lname', title: 'Double-click to rename' }, L.name, el('div', { class: 'lmeta' }, `${Math.round((L.opacity ?? 1) * 100)}%${L.blend && L.blend !== 'source-over' ? ' · ' + (BLENDS.find(b => b[0] === L.blend) || [0, L.blend])[1] : ''}${active ? ' · drawing here' : ''}`));
    name.addEventListener('dblclick', async () => { const inp = el('input', { type: 'text', value: L.name, maxlength: 32 }); const v = await modal('Rename layer', [inp], [['Cancel', null], ['Rename', () => inp.value.trim(), 'primary']]); if (v) send('rename', { name: v }); });
    const row = el('div', { class: 'layer' + (active ? ' active' : '') + (L.visible ? '' : ' hidden-l'), role: 'option', 'aria-selected': active ? 'true' : 'false', onclick: () => { S.layer = L.id; renderLayers(); updateStatus(); } }, eye, el('canvas', { class: 'lthumb' }), name, lock);
    row.querySelector('canvas').replaceWith(Object.assign(th, { className: 'lthumb' }));
    list.append(row);
  }
  const cur = layersMeta.find(l => l.id === S.layer);
  const act = (action, extra) => net.send({ type: 'layer', action, id: S.layer, ...extra });
  p.append(el('div', { class: 'group' }, el('h4', {}, `Layers · shared with everyone`), list,
    el('div', { class: 'btn-grid' },
      el('button', { class: 'btn', onclick: () => act('add') }, '+ New layer'), el('button', { class: 'btn', onclick: () => act('duplicate') }, 'Duplicate'),
      el('button', { class: 'btn', onclick: () => act('move', { dir: 1 }) }, '↑ Move up'), el('button', { class: 'btn', onclick: () => act('move', { dir: -1 }) }, '↓ Move down'),
      el('button', { class: 'btn', onclick: async () => { if (await confirmBox('Merge layer down?', `“${cur && cur.name}” will be combined with the layer beneath it for everyone.`, 'Merge')) act('merge'); } }, 'Merge down'),
      el('button', { class: 'btn danger', onclick: async () => { if (await confirmBox('Delete this layer?', `“${cur && cur.name}” will be removed for everyone. It can be restored afterwards.`, 'Delete layer')) act('delete'); } }, 'Delete'),
    ),
    trashMeta.length ? el('button', { class: 'btn', style: { width: '100%', marginTop: '8px' }, onclick: () => act('restore') }, `↺ Restore “${trashMeta[trashMeta.length - 1].name}”`) : null));
  if (cur) p.append(el('div', { class: 'group' }, el('h4', {}, 'Selected layer'),
    mkSlider('Opacity', () => (cur.opacity ?? 1) * 100, v => { cur.opacity = v / 100; engine.dirty = true; clearTimeout(cur._t); cur._t = setTimeout(() => act('opacity', { value: v / 100 }), 120); }, 0, 100, 1, v => v + '%'),
    (() => { const s = el('select', { 'aria-label': 'Layer blend mode', onchange: () => act('blend', { value: s.value }) }); for (const [k, l] of BLENDS) s.append(el('option', { value: k, selected: (cur.blend || 'source-over') === k }, l)); return el('div', { class: 'row' }, el('label', {}, 'Blend'), s); })(),
    el('button', { class: 'btn danger', style: { width: '100%', marginTop: '8px' }, onclick: clearLayer }, 'Clear this layer…'),
    el('p', { style: { color: 'var(--mute)', fontSize: '14px', margin: '8px 0 0' } }, 'Clearing is just another mark: whoever cleared it can undo it.')));
}
function drawLayerThumb(c, id) {
  const g = c.getContext('2d'); g.fillStyle = PAPER; g.fillRect(0, 0, c.width, c.height);
  const b = engine.contentBounds(); if (!b) return; const L = engine.layers.get(id); if (!L) return;
  const s = Math.min(c.width / (b[2] - b[0]), c.height / (b[3] - b[1])), ox = (c.width - (b[2] - b[0]) * s) / 2, oy = (c.height - (b[3] - b[1]) * s) / 2;
  for (const t of L.tiles.values()) g.drawImage(t.c, ox + (t.tx * TILE - b[0]) * s, oy + (t.ty * TILE - b[1]) * s, TILE * s, TILE * s);
}
let layerThumbT = 0;
async function clearLayer() {
  const L = layersMeta.find(l => l.id === S.layer); if (!L) return; if (L.locked) return toast('That layer is locked.', true);
  if (!(await confirmBox('Clear this layer?', `Everything on “${L.name}” disappears for everyone. You can undo this yourself.`, 'Clear layer'))) return;
  commit({ id: uid('o'), t: 'clear', layer: L.id, by: S.cid });
}

// ================================================================ people panel
let feedList = [];
function renderPeople() {
  const mini = $('#peersMini'); mini.innerHTML = '';
  for (const p of peers.slice(0, 5)) mini.append(el('div', { class: 'av', style: { background: p.color }, title: p.name }, p.name.slice(0, 1).toUpperCase()));
  mini.append(el('span', { class: 'n' }, peers.length === 1 ? 'just you' : `${peers.length} here`));
  const p = $('#p-people'); if (!p) return;
  if (!p.dataset.built) {
    p.dataset.built = 1;
    const input = el('input', { type: 'text', placeholder: 'Say something…', maxlength: 300, 'aria-label': 'Chat message' });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && input.value.trim()) { net.send({ type: 'chat', text: input.value.trim() }); input.value = ''; } });
    p.append(el('div', { class: 'group' }, el('h4', {}, 'In this room'), el('div', { id: 'peerList' })),
      el('div', { class: 'group' }, el('h4', {}, 'Chat'), el('div', { id: 'chatLog', 'aria-live': 'polite' }), input),
      el('div', { class: 'group' }, el('h4', {}, 'Activity'), mkToggle('Show activity notes on the canvas', () => S.showFeed, v => S.showFeed = v), el('div', { id: 'feedLog' })),
      el('div', { class: 'group' }, el('h4', {}, 'You'), el('div', { class: 'row' }, el('span', { style: { fontWeight: 700 } }, S.name), el('button', { class: 'btn small', onclick: renameMe, style: { marginLeft: 'auto' } }, 'Change name')),
        el('button', { class: 'btn', style: { width: '100%' }, onclick: () => { navigator.clipboard && navigator.clipboard.writeText(location.href); toast('Room link copied. Anyone can open it — no codes needed.'); } }, 'Copy room link')));
  }
  const pl = $('#peerList'); pl.innerHTML = '';
  for (const q of peers) pl.append(el('div', { class: 'peer' }, el('span', { class: 'dot', style: { background: q.color } }), q.name + (q.id === me.id ? ' (you)' : ''), el('span', { class: 'tool' }, q.tool || '')));
  renderFeed();
}
function renderFeed() { const f = $('#feedLog'); if (!f) return; f.innerHTML = ''; for (const it of feedList.slice(-14).reverse()) f.append(el('div', { class: 'feed-item' }, it.text)); }
function addChat(item, quiet) {
  const log = $('#chatLog'); if (!log) { renderPeople(); }
  const l = $('#chatLog'); if (!l) return;
  l.append(el('div', { class: 'msg' }, el('b', { style: { color: item.color } }, item.name), ' ', item.text)); l.scrollTop = l.scrollHeight;
  if (!quiet && item.id !== me.id) { if (!$('#p-people').classList.contains('on') || (isMobile() && !$('#side').classList.contains('open'))) { unread++; $('#chatBadge').textContent = unread; $('#chatBadge').classList.remove('hidden'); } if (S.showFeed) toast(`${item.name}: ${item.text}`); }
}

// ================================================================ status
function updateStatus() {
  const L = layersMeta.find(l => l.id === S.layer);
  $('#stTool').textContent = tool().name; $('#stLayer').textContent = L ? 'Layer: ' + L.name + (L.locked ? ' (locked)' : '') : '';
}

// ================================================================ paint & op construction
function buildPaint(t, s) {
  const A = S.colors.a, B = S.useB ? S.colors.b : null;
  const mode = t.paint === 'pattern' ? 'pattern' : S.paintMode;
  if (t.brush && BRUSHES[t.brush].erase) return { k: 's', c: '#000000' };
  switch (mode) {
    case 'gradient': return { k: 'g', type: S.gradient.type, stops: [...S.gradient.stops], angle: S.gradient.angle };
    case 'pattern': { const P = S.pattern; return { k: 'p', name: P.name, scale: P.scale, spacing: P.spacing, rot: P.rot, density: P.density, anchor: P.anchor, c1: A, c2: B, seed: P.seed }; }
    case 'texture': { const T = S.texture; return { k: 't', name: T.name, c1: A, c2: B, intensity: T.intensity, detail: T.detail, scale: T.scale, rot: T.rot, seed: 5, anchor: 'world' }; }
    case 'gen': { const G = S.genPaint; return { k: 'x', gen: G.gen, params: G.params, seed: G.seed, pal: [...(S.activePalette || PALETTES.Riso)], scale: G.scale }; }
  }
  void s; return { k: 's', c: A };
}
const r1 = (v) => Math.round(v * 10) / 10;
function baseOp(t, s) {
  const blend = (t.brush && BRUSHES[t.brush].erase) ? 'destination-out' : s.blend;
  return { id: uid('o'), layer: S.layer, alpha: Math.round(s.alpha * 100) / 100, blend, seed: (Math.random() * 2147483647) | 0, by: S.cid };
}
function symFor(t) { return (t.kind === 'brush' || t.kind === 'shape') && S.sym.m !== 'none' ? { m: S.sym.m, n: S.sym.n, cx: S.sym.cx, cy: S.sym.cy, a: S.sym.a, s: S.sym.s } : undefined; }
function newStroke(t, s) {
  const b = BRUSHES[t.brush];
  const op = { ...baseOp(t, s), t: 'stroke', brush: t.brush, cat: b.erase ? 'eraser' : t.cat === 'draw' ? 'basic' : t.cat, pts: [], size: s.size, paint: buildPaint(t, s), sym: symFor(t) };
  if (b.pixel) { op.px = S.pixel.grid; op.cells = s.cells; if (t.brush === 'pxpat') { op.ppat = s.ppat; op.c2 = S.useB ? S.colors.b : null; } }
  else { op.pr = s.pr; op.hard = s.hard; op.spacing = s.spacing; }
  if (t.cat === 'texture' || t.cat === 'organic' || ['spray', 'air', 'pxspray'].includes(t.brush)) Object.assign(op, { dens: s.dens, jit: s.jit, scale: s.scale, rot: s.rot, intensity: s.intensity });
  if (op.paint.k === 'g') op.glen = S.gradient.glen;
  if (!op.sym) delete op.sym;
  return op;
}
function checkLayer() {
  const L = layersMeta.find(l => l.id === S.layer);
  if (!L) { toast('Pick a layer first.', true); return false; }
  if (L.locked) { toast(`“${L.name}” is locked. Unlock it or choose another layer.`, true); openTab('layers'); return false; }
  if (!L.visible) toast(`“${L.name}” is hidden — your marks will appear when it is shown.`);
  return true;
}
function commit(op) {
  if (op.t !== 'clear') op.bb = opBBox(op);
  const size = JSON.stringify(strip(op)).length;
  if (size > 390 * 1024) { toast('That mark is too large to share. Try a smaller area.', true); return; }
  engine.add(op, true); net.sendOp(op); savePendingSoon();
  undoStack.push(op.id); if (undoStack.length > 300) undoStack.shift(); redoStack = []; updateUndoButtons();
  myMarks++; needDraw = true; layerThumbT = performance.now();
}
let myMarks = 0;

// ================================================================ undo / redo
function undo() {
  while (undoStack.length) { const id = undoStack.pop(), o = engine.byId.get(id); if (!o || o.dead) continue; engine.kill(id); net.send({ type: 'undo', id }); redoStack.push(id); break; }
  updateUndoButtons(); needDraw = true;
}
function redo() {
  while (redoStack.length) { const id = redoStack.pop(), o = engine.byId.get(id); if (!o || !o.dead) continue; engine.revive(o); net.send({ type: 'redo', id }); undoStack.push(id); break; }
  updateUndoButtons(); needDraw = true;
}
function updateUndoButtons() { $('#undoBtn').disabled = !undoStack.length; $('#redoBtn').disabled = !redoStack.length; }
$('#undoBtn').onclick = undo; $('#redoBtn').onclick = redo;

// ================================================================ input
const pointers = new Map();
let live = null;     // in-progress local op {op, kind, canvas, count, camKey, ...}
let curve = null;    // curve tool points
let gesture = null, panning = null, penSeen = false, spaceDown = false, hover = null, touchTap = null;
let lastCursorSend = 0, liveSentIdx = 0, liveHeaderSent = false;

function local(e) { const r = stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
view.addEventListener('pointerdown', onDown);
view.addEventListener('pointermove', onMove);
view.addEventListener('pointerup', onUp);
view.addEventListener('pointercancel', onCancel);
view.addEventListener('pointerleave', () => { hover = null; needDraw = true; });
view.addEventListener('contextmenu', (e) => e.preventDefault());
view.addEventListener('dblclick', () => { if (curve) finishCurve(true); });
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault());

function onDown(e) {
  if (!room) return;
  closeFlyout(); if (isMobile()) closeSheet();
  view.setPointerCapture(e.pointerId);
  const [sx, sy] = local(e); pointers.set(e.pointerId, { x: sx, y: sy, type: e.pointerType, t: performance.now(), x0: sx, y0: sy });
  if (e.pointerType === 'pen') penSeen = true;
  const touches = [...pointers.values()].filter(p => p.type === 'touch');
  if (e.pointerType === 'touch' && (touches.length >= 2 || (penSeen && touches.length === 1))) {
    if (touches.length >= 2) {
      if (live && live.op && performance.now() - live.t0 < 300) cancelLive(); else if (live) finishLive();
      const [a, b] = touches; gesture = { d0: Math.hypot(a.x - b.x, a.y - b.y), m0: [(a.x + b.x) / 2, (a.y + b.y) / 2], cam0: { ...cam }, t0: performance.now(), n: touches.length, moved: false };
    } else panning = { x: sx, y: sy, cam0: { ...cam } };
    return;
  }
  if (gesture) return;
  if (e.button === 1 || e.button === 2 && e.pointerType === 'mouse' || spaceDown) { panning = { x: sx, y: sy, cam0: { ...cam } }; view.style.cursor = 'grabbing'; return; }
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  const t = tool(), s = ts(), [wx, wy] = toWorld(sx, sy);
  if (e.altKey || t.kind === 'picker') { pickColor(sx, sy); return; }
  if (!checkLayer()) return;
  const pressure = e.pointerType === 'pen' ? (e.pressure || 0.5) : 1;
  if (t.kind === 'brush') {
    const op = newStroke(t, s);
    op.pts.push(r1(wx), r1(wy), Math.round(pressure * 100) / 100);
    live = { op, kind: 'stroke', sx: wx, sy: wy, pv: 1, lt: performance.now(), lx: sx, ly: sy, t0: performance.now(), pid: e.pointerId, pen: e.pointerType === 'pen', count: 0, canvas: null };
    liveSentIdx = 0; liveHeaderSent = false;
  } else if (t.kind === 'shape') {
    const k = t.shape, mode = shapeInput(k);
    if (mode === 'click') { if (!curve) { curve = { pts: [r1(wx), r1(wy)] }; $('#curveHint').classList.remove('hidden'); $('#curveHintText').textContent = 'Tap to add points'; } else curve.pts.push(r1(wx), r1(wy)); needDraw = true; return; }
    const op = { ...baseOp(t, s), t: 'shape', kind: k, pts: mode === 'lasso' ? [r1(wx), r1(wy)] : [r1(wx), r1(wy), r1(wx), r1(wy)], size: s.size, paint: buildPaint(t, s), fill: !!s.fill, n: s.n, sym: symFor(t) };
    if (s.dash) op.dash = 1; if (k.startsWith('px')) op.px = S.pixel.grid; if (!op.sym) delete op.sym;
    live = { op, kind: 'shape', mode, t0: performance.now(), pid: e.pointerId, canvas: null };
  } else if (t.kind === 'gen') {
    live = { kind: 'gen', x0: wx, y0: wy, x1: wx, y1: wy, t0: performance.now(), pid: e.pointerId };
  } else if (t.kind === 'fill') {
    doFill(wx, wy, t, s);
  }
  needDraw = true;
}
function onMove(e) {
  const [sx, sy] = local(e); const p = pointers.get(e.pointerId);
  if (p) { p.x = sx; p.y = sy; }
  if (e.pointerType !== 'touch') { hover = [sx, sy]; needDraw = needDraw || tool().kind === 'brush' || !!curve; }
  if (room) { const now = performance.now(); if (now - lastCursorSend > 50) { lastCursorSend = now; sendCursor(sx, sy); } const [wx, wy] = toWorld(sx, sy); $('#stPos').textContent = `${Math.round(wx)}, ${Math.round(wy)}`; }
  if (gesture) {
    const touches = [...pointers.values()].filter(q => q.type === 'touch'); if (touches.length < 2) return;
    const [a, b] = touches, d = Math.hypot(a.x - b.x, a.y - b.y), m = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    if (Math.abs(d - gesture.d0) > 8 || Math.hypot(m[0] - gesture.m0[0], m[1] - gesture.m0[1]) > 8) gesture.moved = true;
    const z = clamp(gesture.cam0.z * d / gesture.d0, 0.05, 32), wx = gesture.cam0.x + gesture.m0[0] / gesture.cam0.z, wy = gesture.cam0.y + gesture.m0[1] / gesture.cam0.z;
    cam.z = z; cam.x = wx - m[0] / z; cam.y = wy - m[1] / z; camChanged(); return;
  }
  if (panning) { cam.x = panning.cam0.x - (sx - panning.x) / cam.z; cam.y = panning.cam0.y - (sy - panning.y) / cam.z; camChanged(); return; }
  if (!live || live.pid !== e.pointerId) return;
  const [wx, wy] = toWorld(sx, sy);
  if (live.kind === 'stroke') {
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    const s = ts(), b = BRUSHES[live.op.brush], k = b.pixel ? 1 : 1 - clamp(s.smooth, 0, 0.95) * 0.92, minD = (b.pixel ? 0.5 : 0.7) / cam.z;
    for (const ce of (evs.length ? evs : [e])) {
      const [cx, cy] = local(ce), [ax, ay] = toWorld(cx, cy), now = ce.timeStamp || performance.now();
      live.sx += (ax - live.sx) * k; live.sy += (ay - live.sy) * k;
      let pr;
      if (live.pen) pr = ce.pressure || 0.5;
      else { const v = Math.hypot(cx - live.lx, cy - live.ly) / Math.max(1, now - live.lt); const target = clamp(1.1 - v * 0.32, 0.25, 1); live.pv = live.pv * 0.75 + target * 0.25; pr = (live.op.brush === 'ink' || live.op.brush === 'liquid') ? live.pv : 1; live.lx = cx; live.ly = cy; live.lt = now; }
      const P = live.op.pts, n = P.length; if (Math.hypot(live.sx - P[n - 3], live.sy - P[n - 2]) < minD) continue;
      if (P.length >= 11990) break;
      P.push(r1(live.sx), r1(live.sy), Math.round(pr * 100) / 100);
    }
    live.dirty = true; needDraw = true;
  } else if (live.kind === 'shape') {
    const P = live.op.pts;
    if (live.mode === 'lasso') { const n = P.length; if (Math.hypot(wx - P[n - 2], wy - P[n - 1]) > 4 / cam.z && n < 4000) P.push(r1(wx), r1(wy)); }
    else { let x = wx, y = wy; if (e.shiftKey) { const dx = x - P[0], dy = y - P[1];
        if (live.mode === 'drag' && live.op.kind !== 'line' && live.op.kind !== 'pxline') { const m = Math.max(Math.abs(dx), Math.abs(dy)); x = P[0] + Math.sign(dx || 1) * m; y = P[1] + Math.sign(dy || 1) * m; }
        else { const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * Math.PI / 12, r = Math.hypot(dx, dy); x = P[0] + Math.cos(a) * r; y = P[1] + Math.sin(a) * r; } }
      P[2] = r1(x); P[3] = r1(y); }
    live.dirty = true; needDraw = true;
  } else if (live.kind === 'gen') {
    live.x1 = wx; live.y1 = wy;
    if (e.shiftKey || ['mandala', 'kaleido'].includes(tool().gen)) { const m = Math.max(Math.abs(wx - live.x0), Math.abs(wy - live.y0)); live.x1 = live.x0 + Math.sign(wx - live.x0 || 1) * m; live.y1 = live.y0 + Math.sign(wy - live.y0 || 1) * m; }
    needDraw = true;
  }
}
function onUp(e) {
  const p = pointers.get(e.pointerId); pointers.delete(e.pointerId);
  if (gesture) {
    const remain = [...pointers.values()].filter(q => q.type === 'touch').length;
    if (remain === 0) { if (!gesture.moved && performance.now() - gesture.t0 < 320) { if (gesture.n >= 3) redo(); else undo(); toast(gesture.n >= 3 ? 'Redo' : 'Undo'); } gesture = null; }
    else if (remain >= 2) { /* keep */ } else if (gesture.n < 3 && remain === 1) { /* wait for all up */ }
    if (p && p.type === 'touch' && [...pointers.values()].filter(q => q.type === 'touch').length === 2) gesture.n = 3;
    return;
  }
  if (panning) { panning = null; view.style.cursor = spaceDown ? 'grab' : 'crosshair'; return; }
  if (!live || live.pid !== e.pointerId) return;
  finishLive(e);
}
function onCancel(e) { pointers.delete(e.pointerId); if (live && live.pid === e.pointerId) cancelLive(); gesture = null; panning = null; }
function cancelLive() { if (live && live.op) net.send({ type: 'cursor', x: 0, y: 0, live: { id: live.op.id, end: 1 } }); live = null; needDraw = true; }
function finishLive(e) {
  const L = live; live = null; needDraw = true;
  if (L.kind === 'stroke') {
    if (e && L.op.pts.length >= 3) { const [sx, sy] = local(e), [wx, wy] = toWorld(sx, sy); const P = L.op.pts, n = P.length; if (Math.hypot(wx - P[n - 3], wy - P[n - 2]) > 0.5 / cam.z && !BRUSHES[L.op.brush].pixel) P.push(r1(wx), r1(wy), P[n - 1]); }
    commit(L.op);
  } else if (L.kind === 'shape') {
    const P = L.op.pts;
    if (L.mode === 'lasso') { if (P.length < 6) return; L.op.fill = L.op.fill !== false; }
    else if (Math.hypot(P[2] - P[0], P[3] - P[1]) < 2 / cam.z && !L.op.kind.startsWith('px')) return;
    commit(L.op);
  } else if (L.kind === 'gen') {
    let { x0, y0, x1, y1 } = L; const t = tool(), s = ts();
    if (Math.hypot(x1 - x0, y1 - y0) < 8 / cam.z) { const half = Math.min(W, H) * 0.32 / cam.z; x0 = L.x0 - half; x1 = L.x0 + half; y0 = L.y0 - half; y1 = L.y0 + half; }
    let bb = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)].map(Math.round);
    const maxS = 2400; if (bb[2] - bb[0] > maxS) bb[2] = bb[0] + maxS; if (bb[3] - bb[1] > maxS) bb[3] = bb[1] + maxS;
    const G = s.gen, params = { rand: G.rand, complex: G.complex, scale: G.scale, dens: G.dens }; if (G.type) params.type = G.type; if (G.sym) params.sym = G.sym; if (t.gen === 'halftone') params.angle = G.angle ?? 30;
    const op = { ...baseOp(t, s), t: 'gen', kind: t.gen, bb, params, pal: [...(S.activePalette || PALETTES.Riso)] };
    if (t.gen === 'halftone' && (G.type === 'canvas')) op.hd = sampleForHalftone(bb);
    commit(op);
  }
}
function finishCurve(commitIt) {
  const c = curve; curve = null; $('#curveHint').classList.add('hidden'); needDraw = true;
  if (!commitIt || !c || c.pts.length < 4) return;
  const t = tool(), s = ts(); if (!checkLayer()) return;
  const op = { ...baseOp(t, s), t: 'shape', kind: 'curve', pts: c.pts, size: s.size, paint: buildPaint(t, s), fill: !!s.fill, closed: s.fill ? 1 : 0, sym: symFor(t) };
  if (s.dash) op.dash = 1; if (!op.sym) delete op.sym; commit(op);
}
$('#curveDone').onclick = () => finishCurve(true); $('#curveCancel').onclick = () => finishCurve(false);

// wheel: trackpad pans, pinch/ctrl zooms, classic mouse wheel zooms
view.addEventListener('wheel', (e) => {
  e.preventDefault(); const [sx, sy] = local(e);
  const mouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
  if (e.ctrlKey || e.metaKey || mouseWheel) zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : mouseWheel ? 0.0015 : 0.01)), sx, sy);
  else { cam.x += e.deltaX / cam.z; cam.y += e.deltaY / cam.z; camChanged(); }
}, { passive: false });

addEventListener('keydown', (e) => {
  if (!room || e.target.closest('input,textarea,select')) return;
  const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod) return;
  if (e.key === ' ') { spaceDown = true; view.style.cursor = 'grab'; e.preventDefault(); return; }
  if (e.key === 'Escape') { if (curve) finishCurve(false); else if (live) cancelLive(); closeFlyout(); closeMenu(); if (document.body.classList.contains('viewmode')) toggleViewMode(); return; }
  if (e.key === 'Enter' && curve) { finishCurve(true); return; }
  const map = { b: 'paint', p: 'pencil', n: 'pen', e: 'eraser', i: 'picker', g: 'fill', l: 'line', r: 'rect', o: 'ellipse', m: 'marker', s: 'spray' };
  if (map[k]) { selectTool(map[k]); return; }
  if (k === '[' || k === ']') { const s = ts(); s.size = clamp(Math.round(s.size * (k === ']' ? 1.2 : 1 / 1.2)) || 1, 1, 400); renderToolPanel(); syncQuick(); showSizeRing(); persistSoon(); return; }
  if (k === 'x') { [S.colors.a, S.colors.b] = [S.colors.b, S.colors.a]; buildColor(); syncSwatches(); return; }
  if (k === 'f') { toggleViewMode(); return; }
  if (k === '0') { fitContent(); return; }
  if (k === '1') { zoomAt(1 / cam.z); return; }
  if (k === '=' || k === '+') { zoomAt(1.25); return; }
  if (k === '-') { zoomAt(0.8); return; }
});
addEventListener('keyup', (e) => { if (e.key === ' ') { spaceDown = false; view.style.cursor = 'crosshair'; } });
$('#zoomIn').onclick = () => zoomAt(1.25); $('#zoomOut').onclick = () => zoomAt(0.8); $('#zoomLabelBtn').onclick = () => zoomAt(1 / cam.z); $('#fitBtn').onclick = fitContent;

// ================================================================ picker & fill
function pickColor(sx, sy) {
  const d = vg.getImageData(Math.round(sx * dpr), Math.round(sy * dpr), 1, 1).data;
  const hex = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
  if (colorUI) colorUI.setColor(hex); syncSwatches(); toast('Picked ' + hex.toUpperCase());
  if (tool().kind === 'picker' && toolById[lastPaintTool]) selectTool(lastPaintTool);
}
let lastPaintTool = 'pencil';
function doFill(wx, wy, t, s) {
  // region: what is on screen (clamped), sampled at world resolution (or pixel-grid resolution)
  const vx0 = cam.x, vy0 = cam.y, vx1 = cam.x + W / cam.z, vy1 = cam.y + H / cam.z;
  const maxSpan = 2000; let rect = [Math.max(vx0, wx - maxSpan / 2), Math.max(vy0, wy - maxSpan / 2), Math.min(vx1, wx + maxSpan / 2), Math.min(vy1, wy + maxSpan / 2)].map(Math.floor);
  const g = t.pixel ? S.pixel.grid : 1;
  if (t.pixel) rect = [Math.floor(rect[0] / g) * g, Math.floor(rect[1] / g) * g, Math.ceil(rect[2] / g) * g, Math.ceil(rect[3] / g) * g];
  const sc = 1 / g, src = engine.composite(rect, sc, { paper: true, layers: s.sample === 'layer' ? [S.layer] : null, fresh: false });
  const w = src.width, h = src.height, data = src.getContext('2d').getImageData(0, 0, w, h).data;
  const px = Math.floor((wx - rect[0]) * sc), py = Math.floor((wy - rect[1]) * sc);
  if (px < 0 || py < 0 || px >= w || py >= h) return;
  const i0 = (py * w + px) * 4, R = data[i0], G = data[i0 + 1], B = data[i0 + 2], A = data[i0 + 3], tol = s.tol;
  const mask = new Uint8Array(w * h), stack = [px, py]; let minx = px, maxx = px, miny = py, maxy = py, count = 0;
  const match = (i) => { const j = i * 4; return Math.abs(data[j] - R) + Math.abs(data[j + 1] - G) + Math.abs(data[j + 2] - B) + Math.abs(data[j + 3] - A) <= tol * 1.6; };
  while (stack.length) {
    const y = stack.pop(), x = stack.pop(); let l = x; while (l >= 0 && !mask[y * w + l] && match(y * w + l)) l--; l++;
    let r = x; while (r < w && !mask[y * w + r] && match(y * w + r)) r++; r--;
    for (let i = l; i <= r; i++) { mask[y * w + i] = 1; count++; }
    if (l < minx) minx = l; if (r > maxx) maxx = r; if (y < miny) miny = y; if (y > maxy) maxy = y;
    for (const ny of [y - 1, y + 1]) { if (ny < 0 || ny >= h) continue; let inRun = false; for (let i = l; i <= r; i++) { const ok = !mask[ny * w + i] && match(ny * w + i); if (ok && !inRun) { stack.push(i, ny); inRun = true; } else if (!ok) inRun = false; } }
  }
  if (!count) return;
  const touchesEdge = minx === 0 || miny === 0 || maxx === w - 1 || maxy === h - 1;
  // grow one pixel to cover antialiased edges (not for pixel art)
  const pad = t.pixel ? 0 : 1; minx = Math.max(0, minx - pad); miny = Math.max(0, miny - pad); maxx = Math.min(w - 1, maxx + pad); maxy = Math.min(h - 1, maxy + pad);
  const mw = maxx - minx + 1, mh = maxy - miny + 1, mc = makeCanvas(mw, mh), mg = mc.getContext('2d'), im = mg.createImageData(mw, mh);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
    const X = x + minx, Y = y + miny; let on = mask[Y * w + X];
    if (!on && pad) on = (X > 0 && mask[Y * w + X - 1]) || (X < w - 1 && mask[Y * w + X + 1]) || (Y > 0 && mask[(Y - 1) * w + X]) || (Y < h - 1 && mask[(Y + 1) * w + X]);
    if (on) im.data[(y * mw + x) * 4 + 3] = 255;
  }
  mg.putImageData(im, 0, 0);
  let url = mc.toDataURL('image/png'), scaleDown = 1;
  while (url.length > 360 * 1024 && scaleDown < 8) { scaleDown *= 2; const c2 = makeCanvas(Math.ceil(mw / scaleDown), Math.ceil(mh / scaleDown)); c2.getContext('2d').drawImage(mc, 0, 0, c2.width, c2.height); url = c2.toDataURL('image/png'); }
  const op = { ...baseOp(t, s), t: 'fill', mask: url, paint: buildPaint(t, s), bb: [rect[0] + minx / sc, rect[1] + miny / sc, rect[0] + (maxx + 1) / sc, rect[1] + (maxy + 1) / sc].map(Math.round) };
  if (t.pixel) op.px = g;
  commit(op);
  if (touchesEdge) toast('The fill reached the edge of the screen. Zoom out to fill a bigger area.');
}
function sampleForHalftone(bb) {
  const w = Math.min(160, Math.max(8, Math.round((bb[2] - bb[0]) / 10))), h = Math.min(160, Math.max(8, Math.round((bb[3] - bb[1]) / 10)));
  const c = engine.composite(bb, Math.min(w / (bb[2] - bb[0]), h / (bb[3] - bb[1])), { paper: true, fresh: false });
  const g2 = makeCanvas(w, h).getContext('2d'); g2.drawImage(c, 0, 0, w, h); const d = g2.getImageData(0, 0, w, h).data; let s = '';
  for (let i = 0; i < w * h; i++) s += String.fromCharCode(Math.round(lum('#' + [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]].map(v => v.toString(16).padStart(2, '0')).join('')) * 255));
  return { w, h, d: btoa(s) };
}

// ================================================================ live collaboration (cursors + in-progress strokes)
const remote = new Map(); // peerId -> {el, x, y, live: {op}, canvas, dirty}
function sendCursor(sx, sy) {
  const [wx, wy] = toWorld(sx, sy), msg = { type: 'cursor', x: wx, y: wy, tool: tool().name, down: !!live };
  if (live && live.op) {
    const op = live.op;
    if (live.kind === 'stroke') {
      const lv = { id: op.id, layer: op.layer, i: liveSentIdx, p: op.pts.slice(liveSentIdx, liveSentIdx + 900) };
      if (!liveHeaderSent || (liveSentIdx === 0)) { const h = strip(op); delete h.pts; lv.h = h; liveHeaderSent = true; }
      liveSentIdx += lv.p.length; msg.live = lv;
    } else if (live.kind === 'shape') { msg.live = { id: op.id, layer: op.layer, h: strip(op), shape: 1 }; }
  }
  net.send(msg);
}
function peerById(id) { return peers.find(p => p.id === id); }
function onRemoteCursor(m) {
  if (!room) return;
  let r = remote.get(m.id);
  if (m.gone) { if (r) { r.el && r.el.remove(); remote.delete(m.id); needDraw = true; } return; }
  const p = peerById(m.id) || { name: 'Guest', color: '#999' };
  if (!r) { r = { el: el('div', { class: 'rcursor' }, el('div', { class: 'pin', style: { background: p.color } }), el('div', { class: 'lbl', style: { background: p.color } }, p.name)) }; $('#cursors').append(r.el); remote.set(m.id, r); }
  if (m.x || m.y) { r.x = m.x; r.y = m.y; } r.el.querySelector('.lbl').textContent = p.name + (m.tool ? ' · ' + m.tool : '');
  if (m.live) {
    const L = m.live;
    if (L.end) { if (r.live && r.live.op.id === L.id) r.live = null; }
    else if (L.shape) { r.live = { op: { ...L.h } }; }
    else {
      if (L.h) r.live = { op: { ...L.h, pts: [] } };
      if (r.live && r.live.op.id === L.id && L.p && r.live.op.pts.length === L.i) r.live.op.pts.push(...L.p);
    }
    r.dirty = true; needDraw = true;
  } else if (!m.down && r.live) { /* finished; the op will arrive */ }
  positionCursor(r);
}
function dropLiveById(id) { for (const r of remote.values()) if (r.live && r.live.op.id === id) { r.live = null; needDraw = true; } }
function positionCursor(r) { const [x, y] = toScreen(r.x || 0, r.y || 0); r.el.style.transform = `translate(${x}px, ${y}px)`; r.el.style.display = x < -50 || y < -50 || x > W + 50 || y > H + 50 ? 'none' : ''; }
function positionCursors() { for (const r of remote.values()) positionCursor(r); }

// ================================================================ render loop
function camKey() { return cam.x + ',' + cam.y + ',' + cam.z + ',' + W + ',' + H; }
function renderWet(entry, op, incremental) {
  if (!entry.canvas) { entry.canvas = makeCanvas(W * dpr, H * dpr); entry.count = 0; entry.key = null; }
  const g = entry.canvas.getContext('2d'), key = camKey(), b = op.t === 'stroke' ? BRUSHES[op.brush] : null;
  const inc = incremental && b && b.kind === 'dab' && entry.key === key;
  if (!inc) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, entry.canvas.width, entry.canvas.height); entry.count = 0; }
  entry.key = key;
  g.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, -cam.x * cam.z * dpr, -cam.y * cam.z * dpr);
  if (op.t === 'stroke' && op.pts.length < 3) return;
  op.bb = opBBox(op);
  try { entry.count = drawOpCore(g, op, { scale: dpr * cam.z, genTile }, inc ? Math.max(0, entry.count - 1) : 0, { noPost: true }); } catch (e) { console.warn(e); }
}
let lastBulkDraw = 0;
function frame() {
  requestAnimationFrame(frame);
  if (!room) return;
  // bulk loading: paint in big batches and redraw the screen only a few times per second
  const bulk = engine.queue.length > 100;
  if (engine.queue.length) engine.pump(bulk ? 40 : 12);
  if (bulk && !live && performance.now() - lastBulkDraw < 250) return;
  if (bulk) lastBulkDraw = performance.now();
  let wetList = null;
  if (live && live.op && live.dirty) { renderWet(live, live.op, live.kind === 'stroke'); live.dirty = false; needDraw = true; }
  for (const r of remote.values()) if (r.live && r.dirty) { renderWet(r, r.live.op, false); r.dirty = false; needDraw = true; }
  if (!needDraw && !engine.dirty) return;
  wetList = [];
  if (live && live.op && live.canvas) wetList.push({ layer: live.op.layer, canvas: live.canvas, alpha: live.op.alpha, blend: live.op.blend === 'destination-out' ? 'source-over' : live.op.blend, erase: live.op.blend === 'destination-out' });
  for (const r of remote.values()) if (r.live && r.canvas) wetList.push({ layer: r.live.op.layer, canvas: r.canvas, alpha: r.live.op.alpha, blend: r.live.op.blend, erase: r.live.op.blend === 'destination-out' });
  if (live && live.op && live.canvas && live.key !== camKey()) { renderWet(live, live.op, false); }
  for (const r of remote.values()) if (r.live && r.canvas && r.key !== camKey()) renderWet(r, r.live.op, false);
  engine.drawView(vg, cam, W, H, dpr, wetList);
  engine.dirty = false; needDraw = false;
  drawOverlay();
  if (layerThumbT && performance.now() - layerThumbT > 1500 && $('#p-layers').classList.contains('on')) { layerThumbT = 0; renderLayers(); }
}
function drawOverlay() {
  og.setTransform(dpr, 0, 0, dpr, 0, 0); og.clearRect(0, 0, W, H);
  const t = tool();
  // pixel grid
  if ((t.cat === 'pixel') && S.pixel.show && S.pixel.grid * cam.z >= 6) {
    const g = S.pixel.grid; og.strokeStyle = 'rgba(0,0,0,.12)'; og.lineWidth = 1; og.beginPath();
    const x0 = Math.floor(cam.x / g) * g, y0 = Math.floor(cam.y / g) * g;
    for (let x = x0; x < cam.x + W / cam.z; x += g) { const sx = Math.round((x - cam.x) * cam.z) + 0.5; og.moveTo(sx, 0); og.lineTo(sx, H); }
    for (let y = y0; y < cam.y + H / cam.z; y += g) { const sy = Math.round((y - cam.y) * cam.z) + 0.5; og.moveTo(0, sy); og.lineTo(W, sy); }
    og.stroke();
  }
  // symmetry guides
  if (S.sym.m !== 'none' && (t.kind === 'brush' || t.kind === 'shape')) {
    const [cx, cy] = toScreen(S.sym.cx, S.sym.cy), R = Math.hypot(W, H);
    og.save(); og.strokeStyle = 'rgba(255,61,139,.55)'; og.lineWidth = 1.5; og.setLineDash([6, 6]); og.beginPath();
    const lines = { h: [90], v: [0], quad: [0, 90], oct: [0, 45, 90, 135] }[S.sym.m] || Array.from({ length: S.sym.m === 'free' ? 0 : S.sym.n }, (_, k) => k * 180 / S.sym.n);
    for (const deg of lines) { const a = deg * Math.PI / 180; og.moveTo(cx - Math.cos(a) * R, cy - Math.sin(a) * R); og.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); }
    og.stroke(); og.restore();
  }
  // brush cursor ring
  if (hover && t.kind === 'brush' && !live) {
    const b = BRUSHES[t.brush], s = ts();
    if (b.pixel) { const g = S.pixel.grid, [wx, wy] = toWorld(hover[0], hover[1]), n = t.brush === 'px1' ? 1 : s.cells, h = Math.floor(n / 2); const [sx, sy] = toScreen((Math.floor(wx / g) - h) * g, (Math.floor(wy / g) - h) * g); og.strokeStyle = '#ff3d8b'; og.lineWidth = 1.5; og.strokeRect(sx, sy, n * g * cam.z, n * g * cam.z); }
    else { const r = Math.max(2, s.size * cam.z / 2); og.strokeStyle = 'rgba(0,0,0,.6)'; og.lineWidth = 1.5; og.beginPath(); og.arc(hover[0], hover[1], r, 0, Math.PI * 2); og.stroke(); og.strokeStyle = 'rgba(255,255,255,.8)'; og.lineWidth = 1; og.beginPath(); og.arc(hover[0], hover[1], r + 1.2, 0, Math.PI * 2); og.stroke(); }
  }
  if (sizeRing && t.kind === 'brush') { const r = Math.max(2, ts().size * cam.z / 2); og.strokeStyle = '#ff3d8b'; og.lineWidth = 2; og.beginPath(); og.arc(W / 2, H / 2, r, 0, Math.PI * 2); og.stroke(); }
  // generator rectangle
  if (live && live.kind === 'gen') { const [a, b] = toScreen(live.x0, live.y0), [c, d] = toScreen(live.x1, live.y1); og.save(); og.strokeStyle = '#ff3d8b'; og.lineWidth = 2; og.setLineDash([8, 6]); og.strokeRect(Math.min(a, c), Math.min(b, d), Math.abs(c - a), Math.abs(d - b)); og.fillStyle = 'rgba(255,61,139,.08)'; og.fillRect(Math.min(a, c), Math.min(b, d), Math.abs(c - a), Math.abs(d - b)); og.restore();
    og.font = '600 15px ' + getComputedStyle(document.body).fontFamily; og.fillStyle = '#0c0c0e'; og.fillText('Release to generate ' + tool().name.toLowerCase(), Math.min(a, c) + 8, Math.min(b, d) - 8); }
  // curve in progress
  if (curve) { og.save(); og.strokeStyle = '#ff3d8b'; og.fillStyle = '#ff3d8b'; og.lineWidth = 2; og.setLineDash([5, 5]); og.beginPath(); const P = curve.pts; for (let i = 0; i < P.length; i += 2) { const [x, y] = toScreen(P[i], P[i + 1]); og.lineTo(x, y); } if (hover) og.lineTo(hover[0], hover[1]); og.stroke(); og.setLineDash([]);
    for (let i = 0; i < P.length; i += 2) { const [x, y] = toScreen(P[i], P[i + 1]); og.beginPath(); og.arc(x, y, 5, 0, Math.PI * 2); og.fill(); }
    if (P.length >= 4) { const op = { t: 'shape', kind: 'curve', pts: hover ? [...P, ...toWorld(hover[0], hover[1])] : P, size: ts().size, paint: buildPaint(tool(), ts()), fill: false }; op.bb = opBBox(op); og.setTransform(dpr * cam.z / dpr, 0, 0, cam.z, -cam.x * cam.z, -cam.y * cam.z); og.globalAlpha = 0.85; drawOpCore(og, op, { scale: cam.z, genTile }); og.globalAlpha = 1; }
    og.restore(); }
}
requestAnimationFrame(frame);

// ================================================================ thumbnails
setInterval(() => uploadThumb(false), 15000);
function uploadThumb(force) {
  if (!room || !joinedState || (!myMarks && !force)) return; if (force && !myMarks) return;
  const b = engine.contentBounds(); if (!b) return;
  const pad = 20, rect = [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
  // crop to 3:2
  let w = rect[2] - rect[0], h = rect[3] - rect[1]; const cx = (rect[0] + rect[2]) / 2, cy = (rect[1] + rect[3]) / 2;
  if (w / h > 1.5) h = w / 1.5; else w = h * 1.5;
  const R = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], s = 480 / w;
  const c = engine.composite(R, s, { paper: true, fresh: false });
  let q = 0.82, url = c.toDataURL('image/jpeg', q); while (url.length > 110000 && q > 0.3) { q -= 0.12; url = c.toDataURL('image/jpeg', q); }
  net.send({ type: 'thumb', data: url }); myMarks = 0;
}

// ================================================================ export & save
let menuEl = null;
function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
function menu(anchor, items) {
  closeMenu(); const m = el('div', { class: 'menu', role: 'menu' });
  for (const it of items) { if (!it) { m.append(el('hr')); continue; } m.append(el('button', { role: 'menuitem', onclick: () => { closeMenu(); it[1](); } }, it[0])); }
  document.body.append(m); const r = anchor.getBoundingClientRect();
  m.style.top = Math.min(innerHeight - m.offsetHeight - 8, r.bottom + 6) + 'px'; m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + 'px';
  setTimeout(() => addEventListener('pointerdown', function h(e) { if (!m.contains(e.target)) { closeMenu(); removeEventListener('pointerdown', h, true); } }, true), 0);
  menuEl = m;
}
$('#exportBtn').onclick = (e) => menu(e.currentTarget, [
  ['Download PNG', () => exportPNG(1)], ['Download high-resolution PNG (2×)', () => exportPNG(2)], ['Download extra-large PNG (4×)', () => exportPNG(4)], ['Download what\'s on screen', exportView], null,
  ['Download SVG', exportSVG], ['Download layers as PNGs (.zip)', exportLayersZip], ['Download layered project file', exportProject], null,
  ['Save snapshot to my gallery', saveSnapshot], ['Copy room link', () => { navigator.clipboard && navigator.clipboard.writeText(location.href); toast('Link copied — no codes, anyone can open it.'); }], ['Clear the selected layer…', clearLayer],
]);
function exportRect(scale) {
  const b = engine.contentBounds(); if (!b) { toast('The canvas is still empty — make a mark first.'); return null; }
  const pad = 24, rect = [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
  let s = scale; while ((rect[2] - rect[0]) * s * (rect[3] - rect[1]) * s > 6.5e7 && s > 0.25) s /= 2;
  if (s !== scale) toast(`That artwork is huge — exporting at ${s}× instead.`);
  return { rect, s };
}
const stamp = () => new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '-');
async function exportPNG(scale) {
  const r = exportRect(scale); if (!r) return; toast('Rendering…');
  await new Promise(res => setTimeout(res, 30));
  const c = engine.composite(r.rect, r.s, { paper: true, fresh: r.s !== 1 });
  c.toBlob(b => download(b, `${fileSafe(room.name)} ${stamp()}${r.s > 1 ? ' ' + r.s + 'x' : ''}.png`), 'image/png');
}
function exportView() { view.toBlob(b => download(b, `${fileSafe(room.name)} view ${stamp()}.png`), 'image/png'); }
function exportProject() {
  const data = { app: 'studio.deeley.org', version: 1, room: room, exported: new Date().toISOString(), layers: layersMeta, ops: engine.ops.filter(o => !o.dead).map(strip) };
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `${fileSafe(room.name)} project ${stamp()}.json`);
}
async function saveSnapshot() {
  const r = exportRect(1); if (!r) return;
  const c = engine.composite(r.rect, Math.min(1, 1600 / Math.max(r.rect[2] - r.rect[0], r.rect[3] - r.rect[1])), { paper: true });
  c.toBlob(async (blob) => { await idb.put('gallery', null, { room: room.id, name: room.name, t: Date.now(), blob, w: c.width, h: c.height }); toast('Saved to your gallery (on this device).'); }, 'image/png');
}
async function exportLayersZip() {
  const r = exportRect(1); if (!r) return; toast('Packing layers…');
  const files = [];
  for (const [i, L] of layersMeta.entries()) {
    const c = engine.layerCanvas(L.id, r.rect, r.s, false);
    const blob = await new Promise(res => c.toBlob(res, 'image/png'));
    files.push({ name: `${String(i + 1).padStart(2, '0')} ${fileSafe(L.name)}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  const comp = engine.composite(r.rect, r.s, { paper: true }); const cb = await new Promise(res => comp.toBlob(res, 'image/png'));
  files.push({ name: '00 composite.png', data: new Uint8Array(await cb.arrayBuffer()) });
  download(new Blob([zip(files)], { type: 'application/zip' }), `${fileSafe(room.name)} layers ${stamp()}.zip`);
}
// minimal store-only ZIP writer
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(d) { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zip(files) {
  const enc = new TextEncoder(), chunks = [], central = []; let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(h.buffer), name, f.data);
    const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), name); off += 30 + name.length + f.data.length;
  }
  const csize = central.reduce((n, a) => n + a.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
  return new Blob([...chunks, ...central, new Uint8Array(e.buffer)]);
}
// SVG: vector where the mark is plain geometry in a solid colour, embedded raster otherwise
async function exportSVG() {
  const r = exportRect(1); if (!r) return; toast('Building SVG…'); await new Promise(res => setTimeout(res, 30));
  const [x0, y0, x1, y1] = r.rect, Wd = x1 - x0, Ht = y1 - y0, esc = (s) => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${Wd}" height="${Ht}" viewBox="${x0} ${y0} ${Wd} ${Ht}">`, `<title>${esc(room.name)} — studio.deeley.org</title>`, `<rect x="${x0}" y="${y0}" width="${Wd}" height="${Ht}" fill="${PAPER}"/>`];
  const vectorOK = (o) => o.paint && o.paint.k === 's' && (o.blend || 'source-over') === 'source-over' && ((o.t === 'stroke' && ['pen', 'marker'].includes(o.brush)) || (o.t === 'shape' && ['line', 'rect', 'frect', 'circle', 'fcircle', 'ellipse', 'polygon', 'star', 'curve', 'freeform', 'nested', 'spiral', 'polyrep', 'radial', 'rose'].includes(o.kind)));
  const pathFor = (o) => { const ctx = new SvgPath(); if (o.t === 'stroke') tracePath(ctx, o.pts); return ctx.d; };
  for (const L of layersMeta) {
    if (L.visible === false) continue;
    const list = engine.ops.filter(o => o.layer === L.id && !o.dead); let start = 0; for (let i = list.length - 1; i >= 0; i--) if (list[i].t === 'clear') { start = i + 1; break; }
    const ops = list.slice(start), hasErase = ops.some(o => o.blend === 'destination-out');
    out.push(`<g id="${esc(L.name)}" opacity="${L.opacity ?? 1}"${L.blend && L.blend !== 'source-over' ? ` style="mix-blend-mode:${L.blend === 'lighter' ? 'plus-lighter' : L.blend}"` : ''}>`);
    let run = [];
    const flush = () => { if (!run.length) return; const c = makeCanvas(Wd, Ht), g = c.getContext('2d'); for (const o of run) { const rr = engine.raster(o, 1); if (rr) engine.blit(g, o, rr, 1, x0, y0, Wd, Ht); else engine.direct(g, o, 1, x0, y0, Wd, Ht); } out.push(`<image x="${x0}" y="${y0}" width="${Wd}" height="${Ht}" xlink:href="${c.toDataURL('image/png')}"/>`); run = []; };
    for (const o of ops) {
      if (hasErase || !vectorOK(o)) { run.push(o); continue; }
      flush();
      const col = o.paint.c, a = o.alpha ?? 1, mats = symMatrices(o.sym);
      for (const m of mats) {
        const tr = mats.length > 1 ? ` transform="matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})"` : '';
        if (o.t === 'stroke') out.push(`<path d="${pathFor(o)}" fill="none" stroke="${col}" stroke-width="${o.size}" stroke-linecap="${o.brush === 'marker' ? 'square' : 'round'}" stroke-linejoin="round" opacity="${a}"${tr}/>`);
        else { const ctx = new SvgCtx(); renderShapeSVG(ctx, o); out.push(`<path d="${ctx.d}" ${ctx.filled ? `fill="${col}"` : `fill="none" stroke="${col}" stroke-width="${o.size}" stroke-linecap="round" stroke-linejoin="round"`}${o.dash ? ` stroke-dasharray="${o.size * 2} ${o.size * 1.6}"` : ''} opacity="${a}"${tr}/>`); }
      }
    }
    flush(); out.push('</g>');
  }
  out.push('</svg>');
  download(new Blob([out.join('\n')], { type: 'image/svg+xml' }), `${fileSafe(room.name)} ${stamp()}.svg`);
}
class SvgPath { constructor() { this.d = ''; } beginPath() { this.d = ''; } moveTo(x, y) { this.d += `M${x.toFixed(1)} ${y.toFixed(1)}`; } lineTo(x, y) { this.d += (this.d ? 'L' : 'M') + `${x.toFixed(1)} ${y.toFixed(1)}`; }
  quadraticCurveTo(a, b, x, y) { this.d += `Q${a.toFixed(1)} ${b.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`; } bezierCurveTo(a, b, c, d, x, y) { this.d += `C${a.toFixed(1)} ${b.toFixed(1)} ${c.toFixed(1)} ${d.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`; } closePath() { this.d += 'Z'; } }
/** Canvas-like recorder so renderShape's own geometry code produces SVG paths. */
class SvgCtx extends SvgPath {
  constructor() { super(); this.filled = false; this.all = ''; }
  beginPath() { this.all += this.d; this.d = ''; }
  arc(x, y, r, a0, a1, ccw) { const full = Math.abs(a1 - a0) >= Math.PI * 2 - 1e-6; if (full) { this.d += `M${(x + r).toFixed(1)} ${y.toFixed(1)}A${r} ${r} 0 1 0 ${(x - r).toFixed(1)} ${y.toFixed(1)}A${r} ${r} 0 1 0 ${(x + r).toFixed(1)} ${y.toFixed(1)}`; return; }
    const sx = x + Math.cos(a0) * r, sy = y + Math.sin(a0) * r, ex = x + Math.cos(a1) * r, ey = y + Math.sin(a1) * r, large = Math.abs(a1 - a0) > Math.PI ? 1 : 0; this.d += `${this.d ? 'L' : 'M'}${sx.toFixed(1)} ${sy.toFixed(1)}A${r} ${r} 0 ${large} ${ccw ? 0 : 1} ${ex.toFixed(1)} ${ey.toFixed(1)}`; }
  ellipse(x, y, rx, ry) { this.d += `M${(x + rx).toFixed(1)} ${y.toFixed(1)}A${rx} ${ry} 0 1 0 ${(x - rx).toFixed(1)} ${y.toFixed(1)}A${rx} ${ry} 0 1 0 ${(x + rx).toFixed(1)} ${y.toFixed(1)}`; }
  rect(x, y, w, h) { this.d += `M${x} ${y}h${w}v${h}h${-w}Z`; }
  fill() { this.filled = true; this.all += this.d; this.d = ''; } stroke() { this.all += this.d; this.d = ''; }
  setLineDash() { } save() { } restore() { } translate() { } rotate() { }
  get dd() { return this.all + this.d; }
}
function renderShapeSVG(ctx, o) {
  // the canvas shape renderer drives a path recorder, so SVG geometry matches the canvas exactly
  renderShape(ctx, { ...o, _style: '#000', _mask: false });
  ctx.d = ctx.dd;
}

// ================================================================ gallery
async function openGallery() {
  const items = ((await idb.all('gallery')) || []).sort((a, b) => b.t - a.t);
  const grid = el('div', { class: 'gallery-grid' });
  const urls = [];
  if (!items.length) grid.append(el('p', {}, 'Nothing here yet. In any room, choose Save & export → Save snapshot to my gallery.'));
  for (const it of items) {
    const u = URL.createObjectURL(it.blob); urls.push(u);
    const fig = el('figure', {}, el('img', { src: u, alt: it.name }), el('figcaption', {}, el('span', {}, it.name, el('br'), new Date(it.t).toLocaleDateString()),
      el('span', {}, el('button', { class: 'btn small', 'aria-label': 'Download', onclick: () => download(it.blob, `${fileSafe(it.name)} ${new Date(it.t).toISOString().slice(0, 10)}.png`) }, '↓'), ' ',
        el('button', { class: 'btn small danger', 'aria-label': 'Delete', onclick: async () => { const ok = await confirmBox('Delete this snapshot?', 'It is only stored on this device.', 'Delete'); if (ok) { await galleryDelete(it); fig.remove(); } } }, '✕'))));
    grid.append(fig);
  }
  await modal('My gallery', [el('p', {}, 'Snapshots you saved from shared artworks. Stored privately on this device.'), grid], [['Close', null, 'primary']]);
  urls.forEach(u => URL.revokeObjectURL(u));
}
async function galleryDelete(it) { if (it.id != null) await idb.del('gallery', it.id); }

// ================================================================ view mode
function toggleViewMode() {
  const on = !document.body.classList.contains('viewmode'); document.body.classList.toggle('viewmode', on);
  if (on) { document.body.append(el('button', { class: 'btn', id: 'exitView', onclick: toggleViewMode }, 'Exit view')); setTimeout(() => { resize(); fitContent(); }, 30); }
  else { $('#exitView') && $('#exitView').remove(); setTimeout(resize, 30); }
}
$('#viewBtn').onclick = toggleViewMode;

// ================================================================ boot
buildColor(); updateUndoButtons();
for (const t of TOOLS) ts(t.id);
window.__studio = { engine, S, net, get room() { return room; }, cam, commit, toWorld, selectTool };
route();
void hexToRgb; void symBBox; void SHAPES; void GENS; void genTile;
