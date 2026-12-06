// Colour system UI: wheel, HSV/RGB/HEX, A/B colours, recents, palettes, gradients,
// and the paint-type switch (solid, gradient, pattern, texture, generator).
import { el, clamp, hexToRgb, rgbToHex, rgbToHsv, hsvToRgb, PALETTES, randomPalette, TAU, makeCanvas } from './util.js';
import { PATTERNS, TEXTURES, patternTile, textureTile } from './paint.js';
import { GENS } from './gens.js';

export function buildColorPanel(root, S, changed) {
  let hsv = rgbToHsv(...hexToRgb(cur()));
  function cur() { return S.colors[S.colors.sel]; }
  function setCur(hex, fromWheel) {
    S.colors[S.colors.sel] = hex; if (!fromWheel) hsv = rgbToHsv(...hexToRgb(hex));
    if (S.paintMode === 'gradient' && S.gradient.sel != null) S.gradient.stops[S.gradient.sel] = hex;
    sync(); changed('color');
  }
  const pushRecent = () => { const c = cur(); S.recents = [c, ...S.recents.filter(x => x !== c)].slice(0, 18); renderRecents(); changed('recents'); };

  root.innerHTML = '';
  // ---- A/B + paint type
  const swA = el('button', { class: 'big', 'aria-label': 'Primary colour', onclick: () => { S.colors.sel = 'a'; hsv = rgbToHsv(...hexToRgb(cur())); sync(); } });
  const swB = el('button', { class: 'big', 'aria-label': 'Secondary colour', onclick: () => { S.colors.sel = 'b'; hsv = rgbToHsv(...hexToRgb(cur())); sync(); } });
  const swap = el('button', { class: 'btn small', title: 'Swap colours (X)', onclick: () => { [S.colors.a, S.colors.b] = [S.colors.b, S.colors.a]; hsv = rgbToHsv(...hexToRgb(cur())); sync(); changed('color'); } }, '⇄ Swap');
  const twoTone = el('label', { class: 'toggle', style: { margin: 0, minHeight: 0 } }, 'Use B in patterns', el('input', { type: 'checkbox', onchange: (e) => { S.useB = e.target.checked; changed('paint'); } }));
  root.append(el('div', { class: 'group' }, el('h4', {}, 'Colours'), el('div', { class: 'ab' }, swA, swB, swap), twoTone));

  // ---- wheel
  const wheel = el('canvas', { id: 'wheel', width: 472, height: 472, 'aria-label': 'Colour wheel' });
  root.append(el('div', { class: 'wheel-wrap' }, wheel));
  const wg = wheel.getContext('2d'), WS = 472, ring = 46, sq = (WS / 2 - ring - 14) * Math.SQRT2, sq0 = (WS - sq) / 2;
  const ringImg = makeCanvas(WS, WS); { const g = ringImg.getContext('2d'), im = g.createImageData(WS, WS);
    for (let y = 0; y < WS; y++) for (let x = 0; x < WS; x++) { const dx = x - WS / 2, dy = y - WS / 2, r = Math.hypot(dx, dy); if (r > WS / 2 - 2 || r < WS / 2 - ring) continue;
      const h = (Math.atan2(dy, dx) / TAU * 360 + 360) % 360, [R, G, B] = hsvToRgb(h, 1, 1), i = (y * WS + x) * 4, a = clamp(Math.min(WS / 2 - 2 - r, r - (WS / 2 - ring)), 0, 1); im.data[i] = R; im.data[i + 1] = G; im.data[i + 2] = B; im.data[i + 3] = a * 255; }
    g.putImageData(im, 0, 0); }
  function drawWheel() {
    wg.clearRect(0, 0, WS, WS); wg.drawImage(ringImg, 0, 0);
    const [hr, hg, hb] = hsvToRgb(hsv[0], 1, 1);
    const g1 = wg.createLinearGradient(sq0, 0, sq0 + sq, 0); g1.addColorStop(0, '#fff'); g1.addColorStop(1, `rgb(${hr},${hg},${hb})`); wg.fillStyle = g1; wg.fillRect(sq0, sq0, sq, sq);
    const g2 = wg.createLinearGradient(0, sq0, 0, sq0 + sq); g2.addColorStop(0, 'rgba(0,0,0,0)'); g2.addColorStop(1, '#000'); wg.fillStyle = g2; wg.fillRect(sq0, sq0, sq, sq);
    const a = hsv[0] / 360 * TAU, rr = WS / 2 - ring / 2 - 1; wg.lineWidth = 5; wg.strokeStyle = '#fff'; wg.beginPath(); wg.arc(WS / 2 + Math.cos(a) * rr, WS / 2 + Math.sin(a) * rr, ring / 2 - 4, 0, TAU); wg.stroke();
    wg.strokeStyle = '#000'; wg.lineWidth = 2; wg.stroke();
    const px = sq0 + hsv[1] * sq, py = sq0 + (1 - hsv[2]) * sq; wg.lineWidth = 5; wg.strokeStyle = hsv[2] > 0.5 ? '#000' : '#fff'; wg.beginPath(); wg.arc(px, py, 13, 0, TAU); wg.stroke();
  }
  let wmode = null;
  const wpick = (e) => { const r = wheel.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * WS, y = (e.clientY - r.top) / r.height * WS;
    if (!wmode) wmode = Math.hypot(x - WS / 2, y - WS / 2) > WS / 2 - ring - 6 ? 'h' : 's';
    if (wmode === 'h') hsv[0] = (Math.atan2(y - WS / 2, x - WS / 2) / TAU * 360 + 360) % 360;
    else { hsv[1] = clamp((x - sq0) / sq, 0, 1); hsv[2] = clamp(1 - (y - sq0) / sq, 0, 1); }
    setCur(rgbToHex(...hsvToRgb(...hsv)), true); };
  wheel.addEventListener('pointerdown', (e) => { wheel.setPointerCapture(e.pointerId); wmode = null; wpick(e); });
  wheel.addEventListener('pointermove', (e) => { if (wheel.hasPointerCapture(e.pointerId)) wpick(e); });
  wheel.addEventListener('pointerup', () => { wmode = null; pushRecent(); });

  // ---- sliders
  const sl = {};
  const mk = (key, label, max, fn) => { const out = el('output'), inp = el('input', { type: 'range', min: 0, max, step: 1, 'aria-label': label });
    inp.addEventListener('input', () => { fn(+inp.value); }); inp.addEventListener('change', pushRecent); sl[key] = [inp, out]; return el('div', { class: 'slider' }, el('label', {}, label), inp, out); };
  const fromHsv = () => setCur(rgbToHex(...hsvToRgb(...hsv)), true);
  const fromRgb = () => setCur(rgbToHex(+sl.r[0].value, +sl.g[0].value, +sl.b[0].value));
  const hex = el('input', { type: 'text', 'aria-label': 'Hex colour', maxlength: 7, spellcheck: 'false', style: { fontFamily: 'var(--mono)' } });
  hex.addEventListener('change', () => { let v = hex.value.trim(); if (!v.startsWith('#')) v = '#' + v; if (/^#[0-9a-f]{6}$/i.test(v) || /^#[0-9a-f]{3}$/i.test(v)) { setCur(rgbToHex(...hexToRgb(v))); pushRecent(); } else sync(); });
  const det = el('details', {}, el('summary', { style: { cursor: 'pointer', color: 'var(--mute)', fontSize: '15px', margin: '6px 0' } }, 'RGB values'),
    mk('r', 'Red', 255, fromRgb), mk('g', 'Green', 255, fromRgb), mk('b', 'Blue', 255, fromRgb));
  root.append(el('div', { class: 'group' },
    mk('h', 'Hue', 360, v => { hsv[0] = v % 360; fromHsv(); }), mk('s', 'Saturation', 100, v => { hsv[1] = v / 100; fromHsv(); }), mk('v', 'Brightness', 100, v => { hsv[2] = v / 100; fromHsv(); }),
    det, el('div', { class: 'row' }, el('label', {}, 'HEX'), hex),
    (() => { const out = el('output'), inp = el('input', { type: 'range', min: 2, max: 100, 'aria-label': 'Opacity' }); inp.addEventListener('input', () => { S.setAlpha(+inp.value / 100); out.textContent = inp.value + '%'; }); sl.alpha = [inp, out]; return el('div', { class: 'slider' }, el('label', {}, 'Opacity'), inp, out); })()));

  // ---- recents
  const recents = el('div', { class: 'sw-row' });
  function renderRecents() { recents.innerHTML = ''; for (const c of S.recents) recents.append(swatchBtn(c)); }
  const swatchBtn = (c) => { const b = el('button', { style: { background: c }, title: c + ' — tap for A, long-press or right-click for B', 'aria-label': 'Colour ' + c });
    let t; b.addEventListener('pointerdown', () => { t = setTimeout(() => { t = null; S.colors.b = c; sync(); changed('color'); }, 450); });
    b.addEventListener('pointerup', () => { if (t) { clearTimeout(t); S.colors.sel = 'a'; setCur(c); } });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); clearTimeout(t); t = null; S.colors.b = c; sync(); changed('color'); }); return b; };
  root.append(el('div', { class: 'group' }, el('h4', {}, 'Recent'), recents));

  // ---- paint type
  const modes = [['solid', 'Solid'], ['gradient', 'Gradient'], ['pattern', 'Pattern'], ['texture', 'Texture'], ['gen', 'Generator']];
  const seg = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Paint type' });
  for (const [k, l] of modes) seg.append(el('button', { 'data-k': k, onclick: () => { S.paintMode = k; renderPaintOpts(); sync(); changed('paint'); } }, l));
  const paintOpts = el('div');
  root.append(el('div', { class: 'group' }, el('h4', {}, 'Paint with'), seg, paintOpts));

  function slider(label, get, set, min, max, step = 1, fmt = (v) => v) {
    const out = el('output', {}, fmt(get())), inp = el('input', { type: 'range', min, max, step, value: get(), 'aria-label': label });
    inp.addEventListener('input', () => { set(+inp.value); out.textContent = fmt(+inp.value); changed('paint'); }); return el('div', { class: 'slider' }, el('label', {}, label), inp, out);
  }
  function renderPaintOpts() {
    paintOpts.innerHTML = '';
    const m = S.paintMode;
    if (m === 'solid') paintOpts.append(el('p', { style: { color: 'var(--mute)', fontSize: '15px', margin: '10px 0 0' } }, 'Brushes paint with colour A. Pattern tools always paint patterns.'));
    if (m === 'gradient') {
      const G = S.gradient, bar = el('div', { class: 'grad-bar' }), stops = el('div', { class: 'grad-stops' });
      const drawBar = () => { bar.style.background = `linear-gradient(90deg, ${G.stops.join(',')})`; };
      const renderStops = () => { stops.innerHTML = ''; G.stops.forEach((c, i) => stops.append(el('button', { class: 'stop' + (G.sel === i ? ' sel' : ''), style: { background: c }, 'aria-label': 'Gradient stop ' + (i + 1), onclick: () => { G.sel = i; S.colors.sel = 'a'; S.colors.a = c; hsv = rgbToHsv(...hexToRgb(c)); renderStops(); sync(); } })));
        if (G.stops.length < 6) stops.append(el('button', { class: 'btn small', onclick: () => { G.stops.push(S.colors.a); G.sel = G.stops.length - 1; renderStops(); drawBar(); changed('paint'); } }, '+ Stop'));
        if (G.stops.length > 2) stops.append(el('button', { class: 'btn small', onclick: () => { G.stops.splice(G.sel ?? G.stops.length - 1, 1); G.sel = null; renderStops(); drawBar(); changed('paint'); } }, '− Remove'));
        drawBar(); };
      G._refresh = () => { renderStops(); };
      const typeSeg = el('div', { class: 'seg' }); for (const [k, l] of [['linear', 'Linear'], ['radial', 'Radial'], ['conic', 'Directional sweep'], ['stroke', 'Along stroke']]) typeSeg.append(el('button', { class: G.type === k ? 'on' : '', onclick: (e) => { G.type = k; [...typeSeg.children].forEach(b => b.classList.toggle('on', b === e.currentTarget)); changed('paint'); } }, l));
      paintOpts.append(el('div', { style: { marginTop: '10px' } }, bar, stops, el('p', { style: { color: 'var(--mute)', fontSize: '14px', margin: '6px 0' } }, 'Select a stop, then pick its colour with the wheel.'), typeSeg,
        slider('Angle', () => G.angle, v => G.angle = v, 0, 360, 1, v => v + '°'), slider('Stroke cycle', () => G.glen, v => G.glen = v, 40, 2000, 10, v => v + 'px')));
      renderStops();
    }
    if (m === 'pattern') paintOpts.append(patternOpts(S, changed, slider));
    if (m === 'texture') {
      const T = S.texture, grid = el('div', { class: 'pat-grid', style: { marginTop: '10px' } });
      for (const [k, l] of TEXTURES) { const c = makeCanvas(96, 96), t = textureTile({ name: k, size: 96, c1: '#141418', c2: null, intensity: 0.8, detail: 0.5, seed: 4 }); c.getContext('2d').drawImage(t.canvas, 0, 0, 96, 96);
        grid.append(el('button', { class: T.name === k ? 'on' : '', title: l, 'aria-label': l, onclick: (e) => { T.name = k; [...grid.children].forEach(b => b.classList.toggle('on', b === e.currentTarget)); changed('paint'); } }, c)); }
      paintOpts.append(grid, slider('Scale', () => T.scale, v => T.scale = v, 0.25, 4, 0.05, v => v.toFixed(2) + '×'), slider('Intensity', () => T.intensity * 100, v => T.intensity = v / 100, 0, 100, 1, v => v + '%'),
        slider('Detail', () => T.detail * 100, v => T.detail = v / 100, 0, 100, 1, v => v + '%'), slider('Rotation', () => T.rot, v => T.rot = v, 0, 360, 1, v => v + '°'));
    }
    if (m === 'gen') {
      const G = S.genPaint, sel = el('select', { 'aria-label': 'Generator for paint', onchange: () => { G.gen = sel.value; changed('paint'); } });
      for (const [k, l] of GENS) sel.append(el('option', { value: k, selected: G.gen === k }, l));
      paintOpts.append(el('div', { class: 'row', style: { marginTop: '10px' } }, el('label', {}, 'Generator'), sel),
        slider('Scale', () => G.scale, v => G.scale = v, 0.2, 4, 0.05, v => v.toFixed(2) + '×'),
        el('div', { class: 'row' }, el('button', { class: 'btn small', onclick: () => { G.seed = (Math.random() * 1e9) | 0; changed('paint'); } }, '↻ New variation'),
          el('span', { style: { color: 'var(--mute)', fontSize: '14px' } }, 'Uses your active palette')));
    }
  }

  // ---- palettes
  const palWrap = el('div');
  function renderPalettes() {
    palWrap.innerHTML = '';
    const work = el('div', { class: 'pal' + (S.activePalette === S.work ? ' active' : '') }, el('div', { class: 'name' }, el('span', {}, 'My palette'),
      el('span', {}, el('button', { class: 'btn small', title: 'Add colour A', onclick: () => { if (!S.work.includes(S.colors.a)) S.work.push(S.colors.a); S.activePalette = S.work; renderPalettes(); changed('palette'); } }, '+ Add'), ' ',
        el('button', { class: 'btn small', onclick: () => { if (!S.work.length) return; const name = prompt('Name this palette', 'Palette ' + (Object.keys(S.saved).length + 1)); if (!name) return; S.saved[name.slice(0, 30)] = [...S.work]; renderPalettes(); changed('palette'); } }, 'Save'))));
    const ws = el('div', { class: 'sw-row' }); S.work.forEach((c, i) => { const b = swatchBtn(c); b.addEventListener('dblclick', () => { S.work.splice(i, 1); renderPalettes(); changed('palette'); }); ws.append(b); });
    if (!S.work.length) ws.append(el('span', { style: { color: 'var(--dim)', fontSize: '14px' } }, 'Add colours to build your own palette (double-tap a swatch to remove).'));
    work.append(ws); palWrap.append(work);
    const add = (name, cols, saved) => { const strip = el('div', { class: 'strip', title: 'Use this palette' }); for (const c of cols) strip.append(el('span', { style: { background: c } }));
      const box = el('div', { class: 'pal' + (S.activePalette && S.activePalette.join() === cols.join() ? ' active' : '') }, el('div', { class: 'name' }, el('span', {}, name),
        saved ? el('button', { class: 'btn small', 'aria-label': 'Delete palette ' + name, onclick: () => { delete S.saved[name]; renderPalettes(); changed('palette'); } }, 'Delete') : null), strip);
      strip.addEventListener('click', (e) => { const r = strip.getBoundingClientRect(), i = Math.floor((e.clientX - r.left) / r.width * cols.length); S.activePalette = cols; S.colors.sel = 'a'; setCur(cols[clamp(i, 0, cols.length - 1)]); S.colors.b = cols[(i + 1) % cols.length]; pushRecent(); renderPalettes(); changed('palette'); });
      palWrap.append(box); };
    for (const [n, c] of Object.entries(S.saved)) add(n, c, true);
    if (S.randomPal) add('Random', S.randomPal, false);
    for (const [n, c] of Object.entries(PALETTES)) add(n, c, false);
  }
  root.append(el('div', { class: 'group' }, el('h4', {}, 'Palettes', el('button', { class: 'btn small pink', onclick: () => { S.randomPal = randomPalette(); S.activePalette = S.randomPal; S.colors.a = S.randomPal[0]; S.colors.b = S.randomPal[1]; hsv = rgbToHsv(...hexToRgb(cur())); renderPalettes(); sync(); changed('palette'); } }, '✦ Random palette')), palWrap));

  function sync() {
    swA.style.background = S.colors.a; swB.style.background = S.colors.b; swA.classList.toggle('sel', S.colors.sel === 'a'); swB.classList.toggle('sel', S.colors.sel === 'b');
    const c = cur(), [r, g, b] = hexToRgb(c);
    const set = (k, v, t) => { sl[k][0].value = v; sl[k][1].textContent = t ?? v; };
    set('h', Math.round(hsv[0]), Math.round(hsv[0]) + '°'); set('s', Math.round(hsv[1] * 100), Math.round(hsv[1] * 100) + '%'); set('v', Math.round(hsv[2] * 100), Math.round(hsv[2] * 100) + '%');
    set('r', r); set('g', g); set('b', b); if (document.activeElement !== hex) hex.value = c.toUpperCase();
    const a = Math.round(S.getAlpha() * 100); set('alpha', a, a + '%');
    [...seg.children].forEach(b => b.classList.toggle('on', b.dataset.k === S.paintMode));
    if (S.gradient._refresh && S.paintMode === 'gradient') S.gradient._refresh();
    drawWheel();
  }
  renderRecents(); renderPaintOpts(); renderPalettes(); sync();
  return { sync, setColor: (hex) => { S.colors.sel = 'a'; setCur(hex); pushRecent(); }, refreshPalettes: renderPalettes };
}

/** Pattern chooser + settings (shared by colour panel and pattern tools). */
export function patternOpts(S, changed, slider) {
  const P = S.pattern, grid = el('div', { class: 'pat-grid', style: { marginTop: '10px' } });
  for (const [k, l] of PATTERNS) { const c = makeCanvas(96, 96), g = c.getContext('2d'), t = patternTile({ name: k, u: 18, f: 0.5, c1: '#141418', c2: null, density: 0.5, seed: 3 }, 1);
    g.fillStyle = g.createPattern(t.canvas, 'repeat'); g.fillRect(0, 0, 96, 96);
    grid.append(el('button', { class: P.name === k ? 'on' : '', title: l, 'aria-label': l, onclick: (e) => { P.name = k; [...grid.children].forEach(b => b.classList.toggle('on', b === e.currentTarget)); changed('pattern'); } }, c)); }
  const anchor = el('label', { class: 'toggle' }, 'Seamless tiling (aligned to the whole canvas)', el('input', { type: 'checkbox', checked: P.anchor !== 'local', onchange: (e) => { P.anchor = e.target.checked ? 'world' : 'local'; changed('pattern'); } }));
  const twoTone = el('label', { class: 'toggle' }, 'Fill gaps with colour B', el('input', { type: 'checkbox', checked: !!S.useB, onchange: (e) => { S.useB = e.target.checked; changed('pattern'); } }));
  return el('div', {}, grid,
    slider('Scale', () => P.scale, v => P.scale = v, 4, 160, 1, v => v + 'px'), slider('Thickness', () => P.spacing * 100, v => P.spacing = v / 100, 4, 96, 1, v => v + '%'),
    slider('Rotation', () => P.rot, v => P.rot = v, 0, 360, 1, v => v + '°'), slider('Density', () => P.density * 100, v => P.density = v / 100, 0, 100, 1, v => v + '%'),
    el('div', { class: 'row' }, el('button', { class: 'btn small', onclick: () => { P.seed = (Math.random() * 1e6) | 0; changed('pattern'); } }, '↻ Randomise'), el('span', { style: { color: 'var(--mute)', fontSize: '14px' } }, 'for organic & random patterns')),
    anchor, twoTone);
}
