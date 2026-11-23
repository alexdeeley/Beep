(() => {
'use strict';
const $ = id => document.getElementById(id);
const CFG = JSON.parse($('wt-config').textContent);
const BIGRAM = JSON.parse($('wt-bigram').textContent);
const Core = WTCore.create(CFG);

/* ======================= Storage ======================= */
const Store = {
  get(k, d) { try { const v = localStorage.getItem('wordtower.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('wordtower.' + k, JSON.stringify(v)); } catch (e) {} },
};

/* ======================= Settings ======================= */
const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const Settings = {
  defs: [
    { key: 'letterSize', label: 'LETTER SIZE', opts: [['0.85', 'S'], ['1', 'M'], ['1.15', 'L'], ['1.3', 'XL']], def: '1.15' },
    { key: 'uiScale', label: 'TEXT & BUTTON SIZE', opts: [['0.9', '90%'], ['1', '100%'], ['1.15', '115%'], ['1.3', '130%']], def: '1' },
    { key: 'contrast', label: 'CONTRAST', opts: [['neon', 'NEON'], ['high', 'HIGH CONTRAST']], def: 'neon' },
    { key: 'anim', label: 'ANIMATION', opts: [['full', 'FULL'], ['reduced', 'REDUCED'], ['off', 'OFF']], def: reduceMotion ? 'reduced' : 'full' },
    { key: 'flash', label: 'SCREEN FLASHING', opts: [['on', 'ON (GENTLE)'], ['off', 'OFF']], def: reduceMotion ? 'off' : 'on' },
    { key: 'rareFx', label: 'RARE LETTER CELEBRATION', opts: [['big', 'BIG'], ['subtle', 'SUBTLE'], ['off', 'OFF']], def: 'big' },
    { key: 'deadEnd', label: 'DEAD-END WARNING', opts: [['on', 'ON'], ['off', 'OFF']], def: 'on' },
    { key: 'music', label: 'MUSIC VOLUME', range: true, def: 60 },
    { key: 'sfx', label: 'SOUND EFFECTS VOLUME', range: true, def: 80 },
    { key: 'lbUrl', label: 'LEADERBOARD SERVER (blank = local demo)', text: true, def: '' },
  ],
  v: {},
  load() { const s = Store.get('settings', {}); for (const d of this.defs) this.v[d.key] = s[d.key] != null ? s[d.key] : d.def; this.apply(); },
  save() { Store.set('settings', this.v); this.apply(); },
  apply() {
    const r = document.documentElement;
    r.style.setProperty('--ls', this.v.letterSize);
    r.style.setProperty('--ui', this.v.uiScale);
    r.classList.toggle('hc', this.v.contrast === 'high');
    r.classList.remove('anim-full', 'anim-reduced', 'anim-off'); r.classList.add('anim-' + this.v.anim);
    document.body.classList.toggle('flashok', this.v.flash === 'on' && this.v.anim !== 'off');
    Audio.setVolumes(this.v.music / 100, this.v.sfx / 100);
  },
  render() {
    const list = $('setList'); list.innerHTML = '';
    for (const d of this.defs) {
      const box = document.createElement('div'); box.className = 'set';
      const h = document.createElement('h3'); h.textContent = d.label; box.appendChild(h);
      if (d.range) {
        const inp = document.createElement('input'); inp.type = 'range'; inp.min = 0; inp.max = 100; inp.step = 5; inp.value = this.v[d.key];
        inp.setAttribute('aria-label', d.label);
        h.textContent = d.label + ': ' + this.v[d.key] + '%';
        inp.oninput = () => { this.v[d.key] = +inp.value; h.textContent = d.label + ': ' + inp.value + '%'; this.save(); };
        inp.onchange = () => Audio.sfx('select', 'e');
        box.appendChild(inp);
      } else if (d.text) {
        const inp = document.createElement('input'); inp.type = 'text'; inp.value = this.v[d.key]; inp.placeholder = 'https://your-server.example.com';
        inp.setAttribute('aria-label', d.label);
        inp.onchange = () => { this.v[d.key] = inp.value.trim().replace(/\/+$/, ''); this.save(); };
        box.appendChild(inp);
      } else {
        const seg = document.createElement('div'); seg.className = 'seg';
        for (const [val, lab] of d.opts) {
          const b = document.createElement('button'); b.textContent = lab; b.setAttribute('aria-pressed', String(this.v[d.key] === val));
          b.onclick = () => { this.v[d.key] = val; this.save(); this.render(); Audio.sfx('select', 'e'); };
          seg.appendChild(b);
        }
        box.appendChild(seg);
      }
      list.appendChild(box);
    }
    const reset = document.createElement('div'); reset.className = 'set';
    reset.innerHTML = '<h3>DATA</h3>';
    const rb = document.createElement('button'); rb.className = 'btn'; rb.textContent = 'RESET PERSONAL STATS';
    rb.onclick = () => { if (confirmReset(rb)) { Stats.reset(); rb.textContent = 'STATS RESET ✓'; } };
    reset.appendChild(rb); list.appendChild(reset);
  },
};
let resetArmed = 0;
function confirmReset(btn) { const now = Date.now(); if (now - resetArmed < 3000) return true; resetArmed = now; live('Tap again to confirm reset'); btn.textContent = 'TAP AGAIN TO CONFIRM'; return false; }

/* ======================= Audio (WebAudio, all synthesized) ======================= */
const Audio = (() => {
  let ctx = null, master, musicG, sfxG, noiseBuf, musicVol = .6, sfxVol = .8;
  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain(); master.gain.value = .9;
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
      master.connect(comp); comp.connect(ctx.destination);
      musicG = ctx.createGain(); sfxG = ctx.createGain(); musicG.connect(master); sfxG.connect(master);
      setVolumes(musicVol, sfxVol);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) { ctx = null; }
  }
  function setVolumes(m, s) { musicVol = m; sfxVol = s; if (ctx) { musicG.gain.value = m * m * .5; sfxG.gain.value = s * s * .9; } }
  function tone(f, t0, dur, { type = 'square', vol = .3, slide = 0, out = sfxG, attack = .005, filter = 0 } = {}) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, f * slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + attack); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = o;
    if (filter) { const bq = ctx.createBiquadFilter(); bq.type = 'lowpass'; bq.frequency.value = filter; o.connect(bq); node = bq; }
    node.connect(g); g.connect(out); o.start(t0); o.stop(t0 + dur + .02);
  }
  function noise(t0, dur, { vol = .3, hp = 0, lp = 0, out = sfxG } = {}) {
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = noiseBuf;
    let node = s;
    if (hp) { const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; node.connect(f); node = f; }
    if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; node.connect(f); node = f; }
    g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    node.connect(g); g.connect(out); s.start(t0); s.stop(t0 + dur + .02);
  }
  const N = n => 440 * Math.pow(2, (n - 69) / 12);
  function sfx(name, arg) {
    if (!ctx || sfxVol <= 0) return;
    const t = ctx.currentTime;
    switch (name) {
      case 'select': { const v = Core.cfg.letterValues[arg] || 1; tone(520 + v * 40, t, .07, { type: 'square', vol: .22 }); tone(1040 + v * 80, t + .02, .05, { type: 'triangle', vol: .12 }); break; }
      case 'rare': tone(N(84), t, .08, { vol: .2 }); tone(N(91), t + .06, .08, { vol: .2 }); tone(N(96), t + .12, .25, { type: 'sawtooth', vol: .18, filter: 4000 });
        noise(t, .25, { vol: .18, hp: 5000 }); for (let i = 0; i < 5; i++) noise(t + .05 * i + Math.random() * .03, .03, { vol: .25, hp: 3000 }); break;
      case 'undo': tone(440, t, .1, { type: 'square', vol: .2, slide: .5 }); break;
      case 'submit': tone(660, t, .05, { vol: .15 }); break;
      case 'valid': { const s = arg || 0; [72, 76, 79, 84].forEach((n, i) => tone(N(n + Math.min(12, s)), t + i * .06, .14, { type: 'square', vol: .2 })); break; }
      case 'big': [60, 64, 67, 72, 76, 79, 84, 88].forEach((n, i) => tone(N(n), t + i * .045, .2, { type: 'sawtooth', vol: .14, filter: 5000 })); noise(t + .36, .5, { vol: .2, hp: 6000 }); break;
      case 'combo': tone(N(84 + Math.min(arg, 12)), t + .25, .2, { type: 'triangle', vol: .25 }); tone(N(91 + Math.min(arg, 12)), t + .32, .25, { type: 'triangle', vol: .2 }); break;
      case 'tick': tone(1600, t, .03, { type: 'square', vol: .06 }); break;
      case 'invalid': tone(140, t, .25, { type: 'sawtooth', vol: .3, filter: 900 }); tone(110, t + .1, .3, { type: 'sawtooth', vol: .3, filter: 700 }); break;
      case 'alarm': { const u = arg; tone(880 + (5 - u) * 140, t, .12, { type: 'square', vol: .24 }); if (u <= 3) tone(880 + (5 - u) * 140, t + .18, .12, { type: 'square', vol: .24 }); break; }
      case 'timeout': tone(300, t, .6, { type: 'sawtooth', vol: .3, slide: .3, filter: 1600 }); noise(t, .4, { vol: .2, lp: 800 }); break;
      case 'cd': tone(arg ? 1320 : 660, t, arg ? .5 : .18, { type: 'square', vol: .28 }); if (arg) tone(1980, t, .5, { type: 'triangle', vol: .15 }); break;
      case 'milestone': [55, 62, 67, 74, 79, 86].forEach((n, i) => tone(N(n), t + i * .07, .35, { type: 'sawtooth', vol: .16, filter: 3500 }));
        tone(N(43), t, 1.0, { type: 'sawtooth', vol: .3, filter: 600 }); noise(t, 1.0, { vol: .15, hp: 8000 }); tone(N(91), t + .45, .6, { type: 'square', vol: .14 }); break;
      case 'gameover': [67, 63, 60, 55, 51, 48].forEach((n, i) => tone(N(n), t + i * .16, .3, { type: 'square', vol: .22, filter: 2500 })); tone(N(36), t + 1, 1.2, { type: 'sawtooth', vol: .3, filter: 400 }); break;
      case 'record': for (let r = 0; r < 3; r++) [72, 76, 79, 84, 79, 84, 88, 91].forEach((n, i) => tone(N(n + r * 2), t + r * .6 + i * .07, .18, { type: 'square', vol: .16 }));
        noise(t, 1.8, { vol: .12, hp: 7000 }); break;
      case 'ui': tone(880, t, .05, { type: 'triangle', vol: .15 }); break;
    }
  }
  /* --- Music: 16-step sequencer; layers and tempo rise with the stage --- */
  let seqTimer = null, step = 0, nextT = 0, intensity = 0, danger = false;
  const bassLines = [[45, 45, 57, 45, 48, 45, 55, 45, 43, 43, 55, 43, 40, 40, 52, 47], [45, 57, 45, 52, 45, 57, 45, 55, 41, 53, 41, 48, 43, 55, 43, 50]];
  const arps = [[69, 72, 76, 72], [69, 72, 77, 72], [67, 71, 74, 71], [64, 67, 71, 67]];
  function schedule() {
    const bpm = Math.min(176, 116 + intensity * 6) + (danger ? 8 : 0);
    const sp = 60 / bpm / 4;
    while (nextT < ctx.currentTime + .12) {
      const s = step % 16, bar = Math.floor(step / 16) % 4, t = nextT;
      const line = bassLines[intensity >= 4 ? 1 : 0];
      if (s % 4 === 0) { tone(150, t, .12, { type: 'sine', vol: .55, slide: .3, out: musicG }); }
      if (intensity >= 1 && (s === 4 || s === 12)) noise(t, .12, { vol: .22, hp: 1500, out: musicG });
      if (s % 2 === 1 || (danger && s % 1 === 0)) noise(t, .03, { vol: danger ? .1 : .07, hp: 7000, out: musicG });
      if (s % 2 === 0 || intensity >= 3) tone(N(line[s] - 12 + (bar === 3 ? 2 : 0)), t, sp * 1.6, { type: 'sawtooth', vol: .2, filter: 500 + intensity * 120, out: musicG });
      if (intensity >= 2) { const a = arps[bar]; tone(N(a[s % 4] + (s >= 8 && intensity >= 5 ? 12 : 0)), t, sp * .9, { type: 'square', vol: .06, filter: 2600, out: musicG }); }
      if (intensity >= 6 && s % 8 === 0) tone(N(arps[bar][0] + 12), t, sp * 6, { type: 'sawtooth', vol: .05, filter: 3000, out: musicG });
      nextT += sp; step++;
    }
  }
  function musicStart() { if (!ctx || seqTimer) return; nextT = ctx.currentTime + .05; seqTimer = setInterval(schedule, 25); }
  function musicStop() { clearInterval(seqTimer); seqTimer = null; }
  return { init, sfx, setVolumes, musicStart, musicStop, setIntensity(i) { intensity = i; }, setDanger(d) { danger = d; }, get ready() { return !!ctx; } };
})();

/* ======================= Effects (particles, flash, shake) ======================= */
const FX = (() => {
  const cv = $('fx'), g = cv.getContext('2d'); let parts = [], raf = 0, dpr = 1;
  function resize() { dpr = Math.min(2, window.devicePixelRatio || 1); cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; cv.style.width = innerWidth + 'px'; cv.style.height = innerHeight + 'px'; }
  addEventListener('resize', resize); resize();
  const level = () => Settings.v.anim === 'full' ? 1 : Settings.v.anim === 'reduced' ? .3 : 0;
  function loop() {
    g.clearRect(0, 0, cv.width, cv.height);
    parts = parts.filter(p => p.life > 0);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.vy += p.gr; p.vx *= .985; p.life -= p.decay; p.rot += p.vr;
      g.globalAlpha = Math.max(0, p.life); g.fillStyle = p.c;
      g.save(); g.translate(p.x * dpr, p.y * dpr); g.rotate(p.rot);
      if (p.shape === 'rect') g.fillRect(-p.s * dpr, -p.s * .5 * dpr, p.s * 2 * dpr, p.s * dpr);
      else { g.beginPath(); g.arc(0, 0, p.s * dpr, 0, 7); g.fill(); }
      g.restore();
    }
    g.globalAlpha = 1;
    raf = parts.length ? requestAnimationFrame(loop) : 0;
  }
  const palette = () => document.documentElement.classList.contains('hc') ? ['#fff', '#ffe14d'] : ['#2ef2ff', '#ff3df2', '#ffe14d', '#39ff88', '#ff9f1c'];
  function burst(x, y, n = 30, { speed = 6, colors = palette(), gr = .12, shape = 'dot', size = 4 } = {}) {
    const k = level(); if (!k) return; n = Math.round(n * k);
    for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, v = speed * (.3 + Math.random());
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * .3, gr, life: 1, decay: .012 + Math.random() * .02, s: size * (.5 + Math.random()), c: colors[i % colors.length], shape, rot: 0, vr: (Math.random() - .5) * .3 }); }
    if (!raf) raf = requestAnimationFrame(loop);
  }
  function confetti(n = 160) {
    const k = level(); if (!k) return; n = Math.round(n * k); const cols = palette();
    for (let i = 0; i < n; i++) parts.push({ x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * .5, vx: (Math.random() - .5) * 3, vy: 2 + Math.random() * 3, gr: .05, life: 1.6, decay: .006, s: 5 + Math.random() * 4, c: cols[i % cols.length], shape: 'rect', rot: Math.random() * 6, vr: (Math.random() - .5) * .3 });
    if (!raf) raf = requestAnimationFrame(loop);
  }
  function flash(strength = .35) {
    if (Settings.v.flash !== 'on' || Settings.v.anim === 'off') return;
    const f = $('flash'); f.animate([{ opacity: Math.min(.45, strength) }, { opacity: 0 }], { duration: 450, easing: 'ease-out' });
  }
  function shake(el, amt = 8) {
    if (level() < .5) return;
    el.animate([{ transform: 'translate(0,0)' }, { transform: `translate(${-amt}px,${amt / 2}px)` }, { transform: `translate(${amt}px,${-amt / 2}px)` }, { transform: 'translate(0,0)' }], { duration: 260 });
  }
  function centerOf(el) { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }
  return { burst, confetti, flash, shake, centerOf };
})();

/* ======================= Personal statistics ======================= */
const Stats = {
  d: null,
  load() { this.d = Object.assign({ best: 0, games: 0, longest: '', words: 0, totalScore: 0, highestStage: 0, lastNick: '' }, Store.get('stats', {})); },
  save() { Store.set('stats', this.d); },
  reset() { const nick = this.d.lastNick; this.d = null; Store.set('stats', {}); this.load(); this.d.lastNick = nick; this.save(); renderMenuStats(); },
  record(run) {
    const d = this.d; const prevBest = d.best;
    d.games++; d.totalScore += run.score; d.words += run.words.length;
    if (run.longest.length > d.longest.length) d.longest = run.longest;
    d.highestStage = Math.max(d.highestStage, run.stage + 1);
    const pb = run.score > prevBest; if (pb) d.best = run.score;
    this.save();
    return { pb, prevBest };
  },
};
function renderMenuStats() {
  const d = Stats.d;
  const items = [['PERSONAL BEST', fmt(d.best)], ['GAMES PLAYED', fmt(d.games)], ['LONGEST WORD', d.longest ? d.longest.toUpperCase() : '—'], ['WORDS MADE', fmt(d.words)],
    ['AVERAGE SCORE', d.games ? fmt(Math.round(d.totalScore / d.games)) : '—'], ['HIGHEST STAGE', d.highestStage || '—']];
  $('statsGrid').innerHTML = items.map(([k, v]) => `<div class="stat"><small>${k}</small><b>${esc(String(v))}</b></div>`).join('');
}

/* ======================= Leaderboard client ======================= */
const Leaderboard = (() => {
  // 'same-origin' is injected by server.js when it serves this file, so the API lives next to the page.
  const raw = () => (new URLSearchParams(location.search).get('lb') || Settings.v.lbUrl || CFG.leaderboardUrl || '').trim();
  const isGlobal = () => !!raw();
  const url = () => raw() === 'same-origin' ? '' : raw().replace(/\/+$/, '');
  async function req(path, opts = {}) {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 7000);
    try {
      const r = await fetch(url() + path, Object.assign({ signal: ctl.signal, headers: { 'Content-Type': 'application/json' } }, opts));
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
      return j;
    } finally { clearTimeout(to); }
  }
  function demoList() { return Store.get('demoLB', []); }
  async function top() {
    if (!isGlobal()) return { mode: 'demo', list: demoList().slice(0, 10) };
    const j = await req('/api/top');
    return { mode: 'global', list: (j.top || []).slice(0, 10) };
  }
  async function submit(payload) {
    if (!isGlobal()) {
      const l = demoList(); const id = payload.runId;
      l.push({ nick: payload.nick, score: payload.score, id }); l.sort((a, b) => b.score - a.score);
      const trimmed = l.slice(0, 50); Store.set('demoLB', trimmed);
      const rank = trimmed.findIndex(e => e.id === id) + 1;
      return { mode: 'demo', rank, top: trimmed.slice(0, 10) };
    }
    const j = await req('/api/submit', { method: 'POST', body: JSON.stringify(payload) });
    return { mode: 'global', rank: j.rank, top: j.top || [], id: j.id };
  }
  function queue(payload) { const q = Store.get('pendingScores', []); if (!q.find(p => p.runId === payload.runId)) q.push(payload); Store.set('pendingScores', q.slice(-5)); }
  async function flushQueue() {
    if (!isGlobal()) return;
    const q = Store.get('pendingScores', []); if (!q.length) return;
    const left = [];
    for (const p of q) { try { await submit(p); } catch (e) { if (!/rate|HTTP 5|abort|fetch|network/i.test(e.message)) continue; left.push(p); } }
    Store.set('pendingScores', left);
  }
  return { top, submit, isGlobal, queue, flushQueue, url };
})();
function renderLb(el, list, highlightId, myScore) {
  if (!list.length) { el.innerHTML = '<li class="empty">No scores yet — be the first!</li>'; return; }
  el.innerHTML = list.map((e, i) => {
    const me = !!highlightId && e.id === highlightId;
    return `<li class="${me ? 'me' : ''}"><span class="r">${i + 1}.</span><span>${esc(e.nick)}${me ? ' ◀ YOU' : ''}</span><span class="s">${fmt(e.score)}</span></li>`;
  }).join('');
}
function setModeTag(el) {
  if (Leaderboard.isGlobal()) { el.textContent = 'WORLDWIDE'; el.className = 'mode'; }
  else { el.textContent = 'LOCAL DEMO'; el.className = 'mode demo'; }
}
async function refreshMenuLb() {
  setModeTag($('lbMode'));
  $('lbNote').textContent = Leaderboard.isGlobal() ? '' : 'Demo mode: scores are saved on this device only. Add a leaderboard server in Settings to compete worldwide.';
  try { const r = await Leaderboard.top(); renderLb($('menuLb'), r.list); }
  catch (e) { $('menuLb').innerHTML = '<li class="empty">⚠ Leaderboard offline. You can still play — scores will be sent when it\'s back.</li>'; }
}

/* ======================= Definitions (optional online source) ======================= */
const Defs = (() => {
  const cache = new Map();
  async function lookup(w) {
    if (cache.has(w)) return cache.get(w);
    if (!navigator.onLine) return null;
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 3000);
    try {
      const r = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(w), { signal: ctl.signal });
      if (!r.ok) { cache.set(w, null); return null; }
      const j = await r.json();
      const m = j[0] && j[0].meanings && j[0].meanings[0];
      const def = m && m.definitions && m.definitions[0] ? `(${m.partOfSpeech}) ${m.definitions[0].definition}` : null;
      cache.set(w, def); return def;
    } catch (e) { return null; } finally { clearTimeout(to); }
  }
  let hideT = 0;
  async function show(w) {
    const el = $('defpop');
    el.innerHTML = `<b>★ RARE WORD: ${esc(w)}</b><p>Looking up…</p>`; el.classList.add('on');
    clearTimeout(hideT); hideT = setTimeout(() => el.classList.remove('on'), 5500);
    const d = await lookup(w);
    if (!el.classList.contains('on')) return;
    el.querySelector('p').textContent = d ? (d.length > 160 ? d.slice(0, 157) + '…' : d) : 'An obscure one! (No definition available offline.)';
  }
  return { show, hide() { $('defpop').classList.remove('on'); } };
})();

/* ======================= Helpers ======================= */
const fmt = n => Number(n).toLocaleString('en-US');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function live(msg) { $('live').textContent = ''; setTimeout(() => $('live').textContent = msg, 20); }
function show(id) { $('banner').classList.remove('on'); for (const s of document.querySelectorAll('.screen')) s.classList.toggle('on', s.id === id); }
function sanitizeNick(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9 _\-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12); }

/* ======================= Dictionary loading ======================= */
let DICT = null;
async function loadDictionary() {
  const b64 = $('wt-dict').textContent.trim();
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const ds = new DecompressionStream('gzip');
  const text = await new Response(new Blob([bin]).stream().pipeThrough(ds)).text();
  DICT = new WTCore.Dictionary(text.split('\n'));
}

/* ======================= GAME ======================= */
const Game = (() => {
  let S = null;           // run state (from Core) + UI state
  let raf = 0, lastFrame = 0;
  let rowSeq = 0;
  const rowEls = new Map();

  function start() {
    Audio.init();
    const seed = (Math.random() * 2 ** 32) >>> 0;
    S = {
      run: Core.newRun(), rng: WTCore.mulberry32(seed), seed,
      runId: Date.now().toString(36) + '-' + seed.toString(36),
      tower: [],            // {id, letters[], sel, attempt, failed}
      attempt: 0, attemptStart: 0, attemptDur: Core.stage(0).time * 1000,
      gameTime: 0, events: [], phase: 'countdown', lastSec: 99, busy: false, ended: false,
    };
    for (const el of rowEls.values()) el.remove(); rowEls.clear();
    $('tower').innerHTML = '';
    document.body.classList.remove('danger', 'boss', 'paused');
    document.documentElement.style.setProperty('--hue', '0deg');
    $('feedback').innerHTML = ''; $('scorepop').className = ''; Defs.hide();
    show('game');
    pushRow();
    updateHud(); renderTower(); renderWord(); renderTimer();
    const mine = S;
    countdown(mine, () => { S.phase = 'playing'; Audio.setIntensity(0); Audio.musicStart(); lastFrame = performance.now(); loop(); });
  }

  function countdown(mine, done) {
    const ov = $('countdown'), num = $('cdnum'); ov.classList.add('on');
    const seq = ['3', '2', '1', 'GO!']; let i = 0;
    const stepFn = () => {
      if (S !== mine || S.phase !== 'countdown') { if (S === mine) ov.classList.remove('on'); return; }
      if (i >= seq.length) { ov.classList.remove('on'); done(); return; }
      num.textContent = seq[i]; num.className = seq[i] === 'GO!' ? 'go' : '';
      void num.offsetWidth; num.style.animation = 'none'; void num.offsetWidth; num.style.animation = '';
      Audio.sfx('cd', seq[i] === 'GO!'); live(seq[i]);
      if (seq[i] === 'GO!') { FX.flash(.25); FX.burst(innerWidth / 2, innerHeight / 2, 60, { speed: 9 }); }
      i++; setTimeout(stepFn, i === seq.length ? 520 : 700);
    };
    stepFn();
  }

  /* ----- tower ----- */
  const attemptRows = () => S.tower.filter(r => r.attempt === S.attempt);
  const currentWord = () => attemptRows().filter(r => r.sel >= 0).map(r => r.letters[r.sel]).join('');
  const activeRow = () => S.tower[S.tower.length - 1];
  function pushRow() {
    const { letters } = Core.generateRow(currentWord(), S.run.stage, DICT, S.rng);
    S.tower.push({ id: ++rowSeq, letters, sel: -1, attempt: S.attempt, failed: false });
    if (S.tower.length > 80) S.tower.splice(0, S.tower.length - 80);
  }

  function renderTower() {
    const vis = S.tower.slice(-CFG.visibleRows).reverse(); // slot 0 = newest (top)
    const keep = new Set(vis.map(r => r.id));
    const towerIds = new Set(S.tower.map(r => r.id));
    for (const [id, el] of rowEls) {
      if (!keep.has(id)) {
        rowEls.delete(id);
        el.classList.add(towerIds.has(id) ? 'leave-down' : 'leave-up');
        if (towerIds.has(id)) el.style.transform = `translateY(calc(${CFG.visibleRows} * (var(--tile) + var(--gap) + 12px))) scale(.8)`;
        setTimeout(() => el.remove(), 360);
      }
    }
    vis.forEach((r, slot) => {
      let el = rowEls.get(r.id);
      const isNew = !el;
      if (isNew) {
        el = document.createElement('div'); el.className = 'trow enter';
        el.style.transform = 'translateY(calc(-1 * var(--tile))) scale(.9)';
        r.letters.forEach((ch, i) => {
          const b = document.createElement('button'); b.className = 'tile' + (Core.isRareLetter(ch) ? ' rare' : '');
          b.dataset.i = i; b.innerHTML = `${ch}<span class="v">${CFG.letterValues[ch]}</span>`;
          b.setAttribute('aria-label', `${ch.toUpperCase()}, ${CFG.letterValues[ch]} points${Core.isRareLetter(ch) ? ', rare letter' : ''}`);
          b.addEventListener('click', ev => onTile(r.id, i, ev.currentTarget));
          el.appendChild(b);
        });
        $('tower').appendChild(el); rowEls.set(r.id, el);
      }
      const active = slot === 0 && r.sel < 0;
      el.classList.toggle('active', active);
      el.classList.toggle('past', !active);
      el.classList.toggle('old', r.attempt !== S.attempt);
      el.classList.toggle('failed', r.failed);
      el.querySelectorAll('.tile').forEach((t, i) => {
        t.classList.toggle('sel', r.sel === i);
        t.tabIndex = active ? 0 : -1;
        t.disabled = !active;
        t.setAttribute('aria-pressed', String(r.sel === i));
      });
      const y = `translateY(calc(${slot} * (var(--tile) + var(--gap) + 12px)))`;
      if (isNew) requestAnimationFrame(() => requestAnimationFrame(() => { el.classList.remove('enter'); el.style.transform = y; }));
      else el.style.transform = y;
    });
    // dead-end hint
    const w = currentWord();
    const minLen = Core.stage(S.run.stage).minLen;
    const dead = Settings.v.deadEnd === 'on' && w.length > 0 && !DICT.hasCompletion(w, Math.max(minLen, w.length + 1)) && !(DICT.has(w) && w.length >= minLen);
    const top = rowEls.get(activeRow().id); if (top) top.classList.toggle('dead', dead && top.classList.contains('active'));
  }

  function onTile(rowId, i, btn) {
    if (!S || S.phase !== 'playing') return;
    const r = activeRow();
    if (!r || r.id !== rowId || r.sel >= 0) return;  // only one letter per row, only the active row
    r.sel = i;
    const ch = r.letters[i];
    btn.classList.add('pop');
    if (Core.isRareLetter(ch)) rareSelected(btn); else Audio.sfx('select', ch);
    pushRow();
    renderTower(); renderWord();
  }
  function rareSelected(btn) {
    const mode = Settings.v.rareFx;
    Audio.sfx(mode === 'off' ? 'select' : 'rare', 'q');
    if (mode === 'off') return;
    const [x, y] = FX.centerOf(btn);
    FX.burst(x, y, mode === 'big' ? 46 : 14, { speed: mode === 'big' ? 7 : 4, colors: ['#ff3df2', '#ffe14d', '#ffffff'], shape: 'rect', size: 3 });
    if (mode === 'big') { FX.flash(.15); feedback('★ RARE LETTER! +' + CFG.rareLetterBonus, 'info'); }
  }
  function undo() {
    if (!S || S.phase !== 'playing') return;
    const rows = attemptRows();
    const selected = rows.filter(r => r.sel >= 0);
    if (!selected.length) { feedback('NOTHING TO UNDO', 'info'); return; }
    // remove the active (unselected) row of this attempt, reopen the last selected row
    const act = activeRow();
    if (act.sel < 0 && act.attempt === S.attempt) S.tower.pop();
    const last = activeRow(); last.sel = -1;
    Audio.sfx('undo');
    renderTower(); renderWord(); $('feedback').innerHTML = '';
  }

  function submit() {
    if (!S || S.phase !== 'playing' || S.busy) return;
    const w = currentWord();
    if (!w) { feedback('PICK LETTERS FIRST', 'info'); return; }
    S.busy = true;     // guards against double-scoring
    Audio.sfx('submit');
    const res = Core.applyWord(S.run, w, DICT);
    if (!res.ok) {
      const minLen = Core.stage(S.run.stage).minLen;
      const msg = { short: `TOO SHORT — NEED ${minLen}+ LETTERS`, used: `"${w.toUpperCase()}" ALREADY USED`, notword: `"${w.toUpperCase()}" ISN'T IN THE DICTIONARY` }[res.reason] || 'INVALID WORD';
      feedback('✗ ' + msg, 'bad'); Audio.sfx('invalid');
      const wa = $('wordarea'); wa.classList.remove('bad'); void wa.offsetWidth; wa.classList.add('bad');
      S.busy = false; return;   // letters stay visible
    }
    S.events.push({ type: 'word', w, t: Math.round(S.gameTime) });
    const b = res.breakdown;
    // clear word, continue from current tower position
    const act = activeRow(); if (act.sel < 0 && act.attempt === S.attempt) S.tower.pop();
    S.attempt++;
    pushRow();
    S.attemptStart = S.gameTime; S.attemptDur = Core.stage(S.run.stage).time * 1000; S.lastSec = 99;
    renderTower(); renderWord(); updateHud(); renderTimer();
    scorePopup(w, b);
    const big = w.length >= 7 || b.jackpot;
    Audio.sfx(big ? 'big' : 'valid', S.run.streak);
    if (S.run.streak >= 2) Audio.sfx('combo', S.run.streak);
    $('feedback').innerHTML = '';
    const [x, y] = FX.centerOf($('wordarea'));
    FX.burst(x, y, 20 + w.length * 6, { speed: 4 + w.length * .6 });
    if (b.jackpot) { FX.confetti(120); FX.flash(.3); FX.shake($('game'), 10); }
    if (Core.isObscure(w, BIGRAM)) Defs.show(w);
    live(`${w}, plus ${b.total} points. Score ${S.run.score}.`);
    if (res.stageUps.length) milestone(res.stageUps[res.stageUps.length - 1], res.stageUps.reduce((a, s) => a + s.bonus, 0));
    S.busy = false;
  }

  function milestone(up, bonus) {
    const st = up.info;
    Audio.sfx('milestone'); Audio.setIntensity(up.stage);
    $('b1').textContent = `STAGE ${up.stage + 1}!`;
    $('b2').textContent = `MIN ${st.minLen} LETTERS · ${st.time}s TIMER · +${fmt(bonus)} BONUS`;
    const bn = $('banner'); bn.classList.remove('on'); void bn.offsetWidth; bn.classList.add('on');
    setTimeout(() => bn.classList.remove('on'), 2400);
    document.documentElement.style.setProperty('--hue', (up.stage * 47) % 360 + 'deg');
    document.documentElement.style.setProperty('--speed', Math.max(3, 14 - up.stage * 1.2) + 's');
    document.body.classList.add('boss'); setTimeout(() => document.body.classList.remove('boss'), 2600);
    FX.flash(.4); FX.confetti(80 + up.stage * 20);
    for (let i = 0; i < 3; i++) setTimeout(() => FX.burst(innerWidth * (.2 + .3 * i), innerHeight * .38, 50 + up.stage * 8, { speed: 9 }), i * 160);
    live(`Stage ${up.stage + 1}. Minimum ${st.minLen} letters.`);
    updateHud();
  }

  function timeout() {
    S.events.push({ type: 'timeout', t: Math.round(S.gameTime) });
    const r = Core.applyTimeout(S.run);
    attemptRows().forEach(row => { if (row.sel >= 0) row.failed = true; });
    const act = activeRow(); if (act.sel < 0 && act.attempt === S.attempt) S.tower.pop();
    Audio.sfx('timeout'); FX.shake($('game'), 12); FX.flash(.3);
    document.body.classList.remove('danger'); Audio.setDanger(false);
    if (r.over) { updateHud(); renderWord(); end(); return; }
    S.attempt++; pushRow();
    S.attemptStart = S.gameTime; S.attemptDur = Core.stage(S.run.stage).time * 1000; S.lastSec = 99;
    feedback(`⏱ TIME UP! −1 ♥ (${r.lives} LEFT)`, 'bad');
    live(`Time up. ${r.lives} lives left.`);
    renderTower(); renderWord(); updateHud();
  }

  /* ----- timer loop (game time only advances while playing) ----- */
  function loop() {
    cancelAnimationFrame(raf);
    const tick = now => {
      if (!S || S.phase !== 'playing') return;
      const dt = Math.min(100, now - lastFrame); lastFrame = now;
      S.gameTime += dt;
      renderTimer();
      if (S.gameTime - S.attemptStart >= S.attemptDur) timeout();
      if (S.phase === 'playing') raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  function renderTimer() {
    const left = Math.max(0, S.attemptDur - (S.gameTime - S.attemptStart));
    const frac = left / S.attemptDur, sec = Math.ceil(left / 1000);
    $('clock').textContent = sec;
    $('bar').style.transform = `scaleX(${frac})`;
    const tm = $('timer');
    const warn = sec <= 10 || frac < .3, danger = sec <= 5;
    tm.classList.toggle('warn', warn && !danger); tm.classList.toggle('danger', danger);
    document.body.classList.toggle('danger', danger && S.phase === 'playing');
    Audio.setDanger(danger);
    if (sec !== S.lastSec) {
      if (S.phase === 'playing' && sec <= 5 && sec > 0) { Audio.sfx('alarm', sec); live(String(sec)); }
      S.lastSec = sec;
    }
  }

  /* ----- pause ----- */
  function pause() {
    if (!S || S.phase !== 'playing') return;
    S.phase = 'paused'; cancelAnimationFrame(raf);
    Audio.musicStop(); document.body.classList.add('paused');
    $('pause').classList.add('on'); $('resumeBtn').focus();
  }
  function resume() {
    if (!S || S.phase !== 'paused') return;
    $('pause').classList.remove('on'); document.body.classList.remove('paused');
    S.phase = 'playing'; lastFrame = performance.now(); Audio.musicStart(); loop();
  }
  function quit() {
    if (S) S.phase = 'quit'; cancelAnimationFrame(raf); Audio.musicStop();
    $('pause').classList.remove('on'); $('countdown').classList.remove('on'); document.body.classList.remove('paused', 'danger');
  }

  /* ----- end ----- */
  function end() {
    S.phase = 'over'; cancelAnimationFrame(raf); Audio.musicStop();
    Audio.sfx('gameover'); document.body.classList.remove('danger');
    const pb = Stats.record(S.run);
    setTimeout(() => GameOver.open(S, pb), 1300);
  }

  /* ----- HUD / word ----- */
  function updateHud() {
    const st = Core.stage(S.run.stage);
    $('score').textContent = fmt(S.run.score);
    $('stageLbl').textContent = 'STAGE ' + (S.run.stage + 1);
    $('minlen').textContent = 'MIN ' + st.minLen;
    $('lives').textContent = '♥'.repeat(S.run.lives) + '♡'.repeat(Math.max(0, CFG.lives - S.run.lives));
    $('hudLives').setAttribute('aria-label', S.run.lives + ' lives left');
  }
  function renderWord() {
    const w = currentWord(), wa = $('wordarea');
    wa.classList.toggle('has', w.length > 0);
    wa.innerHTML = w ? [...w].map(ch => `<div class="wtile${Core.isRareLetter(ch) ? ' rare' : ''}">${ch}</div>`).join('') : '<span class="hint">TAP A LETTER IN THE ▼ ROW</span>';
    wa.setAttribute('aria-label', w ? 'Your word: ' + w.split('').join(' ') : 'Your word is empty');
    wa.scrollLeft = wa.scrollWidth;
    const minLen = Core.stage(S.run.stage).minLen;
    const c = $('wcount'); c.textContent = w.length + '/' + minLen; c.classList.toggle('ok', w.length >= minLen);
    $('submit').classList.toggle('ready', w.length >= minLen && DICT.has(w) && !S.run.used.has(w));
  }
  let fbT = 0;
  function feedback(msg, kind) {
    const f = $('feedback'); f.innerHTML = `<span class="msg ${kind}">${esc(msg)}</span>`;
    clearTimeout(fbT); fbT = setTimeout(() => { f.innerHTML = ''; }, kind === 'bad' ? 2600 : 1800);
    if (kind === 'bad') live(msg);
  }
  let popT = 0;
  function scorePopup(w, b) {
    const p = $('scorepop');
    const lines = [['LETTERS', '+' + b.base]];
    if (b.rare) lines.push([`★ RARE ×${b.rareCount}`, '+' + b.rare]);
    if (b.lengthBonus) lines.push([`LENGTH (${w.length})`, '+' + b.lengthBonus]);
    if (b.lengthMult > 1) lines.push(['LONG WORD', '×' + b.lengthMult]);
    if (b.comboMult > 1) lines.push(['COMBO', '×' + b.comboMult]);
    p.innerHTML = `<div class="w">${esc(w)} <span class="tot">+${fmt(b.total)}</span></div>` +
      (b.jackpot ? `<div class="jp">💰 ${esc(b.jackpotLabel)} +${fmt(b.jackpot)}</div>` : '') +
      `<div class="chips">${lines.map(([a, v]) => `<span class="ln">${a} <b>${v}</b></span>`).join('')}</div>`;
    p.className = ''; void p.offsetWidth; p.className = 'on';
    clearTimeout(popT);
    const hold = 1300 + lines.length * 150 + (b.jackpot ? 600 : 0);
    popT = setTimeout(() => { p.className = 'on out'; popT = setTimeout(() => p.className = '', 360); }, hold);
    // tick the score up
    let n = 0; const ticks = Math.min(10, lines.length + 3);
    const ti = setInterval(() => { Audio.sfx('tick'); if (++n >= ticks) clearInterval(ti); }, 45);
    FX.shake($('hudScore'), 4);
  }

  /* ----- keyboard ----- */
  function key(e) {
    if (!S) return;
    if (e.key === 'Escape') { e.preventDefault(); S.phase === 'paused' ? resume() : pause(); return; }
    if (S.phase !== 'playing') return;
    if (e.key === 'Backspace') { e.preventDefault(); undo(); return; }
    if (e.key === 'Enter') { e.preventDefault(); submit(); return; }
    if (/^[a-zA-Z]$/.test(e.key) && !e.metaKey && !e.ctrlKey) {
      const r = activeRow(); const i = r.letters.indexOf(e.key.toLowerCase());
      if (i >= 0) { const el = rowEls.get(r.id); onTile(r.id, i, el.querySelectorAll('.tile')[i]); }
      else feedback(`NO "${e.key.toUpperCase()}" IN THIS ROW`, 'info');
    }
  }

  return { start, pause, resume, quit, undo, submit, key, get state() { return S; }, _debug: { currentWord, activeRow, timeout } };
})();

/* ======================= Game over / submission ======================= */
const GameOver = (() => {
  let S = null, submitted = false, lastPayload = null;
  function open(state, pb) {
    S = state; submitted = false;
    const run = S.run;
    show('over');
    $('finalScore').textContent = fmt(run.score);
    const badges = [];
    if (pb.pb && pb.prevBest > 0) badges.push('<span class="badge">★ NEW PERSONAL BEST! ★</span>');
    else if (pb.pb) badges.push('<span class="badge">FIRST SCORE ON THE BOARD!</span>');
    else badges.push(`<span class="badge" style="border-color:var(--dim);color:var(--dim)">BEST: ${fmt(pb.prevBest)}</span>`);
    $('badges').innerHTML = badges.join('');
    const items = [['HIGHEST MIN LENGTH', run.maxMinLen], ['LONGEST WORD', run.longest ? run.longest.toUpperCase() : '—'], ['VALID WORDS', run.words.length], ['STAGE REACHED', run.stage + 1]];
    $('overStats').innerHTML = items.map(([k, v]) => `<div class="stat"><small>${k}</small><b>${esc(String(v))}</b></div>`).join('');
    $('nick').value = Stats.d.lastNick || '';
    $('sendScore').disabled = false; $('sendScore').textContent = 'SUBMIT ➜';
    $('submitStatus').textContent = ''; $('submitStatus').className = '';
    setModeTag($('lbMode2'));
    $('submitPanel').style.display = run.score > 0 ? '' : 'none';
    Leaderboard.top().then(r => renderLb($('overLb'), r.list)).catch(() => { $('overLb').innerHTML = '<li class="empty">⚠ Leaderboard unreachable right now.</li>'; });
    if (pb.pb && pb.prevBest > 0) celebrate('NEW PERSONAL BEST!');
    live(`Game over. Final score ${run.score}.`);
    setTimeout(() => (run.score > 0 ? $('nick') : $('againBtn')).focus({ preventScroll: true }), 200);
  }
  function celebrate(text) {
    Audio.sfx('record'); FX.confetti(260); FX.flash(.4);
    for (let i = 0; i < 6; i++) setTimeout(() => FX.burst(Math.random() * innerWidth, innerHeight * (.2 + Math.random() * .4), 70, { speed: 10 }), i * 220);
    $('b1').textContent = text; $('b2').textContent = 'INCREDIBLE CLIMB!';
    const bn = $('banner'); bn.classList.remove('on'); void bn.offsetWidth; bn.classList.add('on'); setTimeout(() => bn.classList.remove('on'), 2400);
  }
  async function send() {
    if (!S || submitted) return;
    const nick = sanitizeNick($('nick').value);
    const st = $('submitStatus');
    if (!nick) { st.textContent = 'Please enter a nickname (letters & numbers).'; st.className = 'err'; $('nick').focus(); return; }
    Stats.d.lastNick = nick; Stats.save();
    submitted = true; $('sendScore').disabled = true; $('sendScore').textContent = 'SENDING…';
    lastPayload = { v: CFG.version, nick, score: S.run.score, runId: S.runId, events: S.events, longest: S.run.longest };
    try {
      const r = await Leaderboard.submit(lastPayload);
      renderLb($('overLb'), r.top, r.mode === 'global' ? r.id : lastPayload.runId);
      st.className = 'ok';
      if (r.rank === 1) { st.textContent = r.mode === 'global' ? '#1 IN THE WORLD!' : '#1 on this device (demo mode).'; celebrate(r.mode === 'global' ? 'NEW WORLD RECORD!' : 'NEW #1 SCORE!'); $('badges').insertAdjacentHTML('beforeend', '<span class="badge world">🏆 #1 ' + (r.mode === 'global' ? 'WORLDWIDE' : 'LOCAL') + '</span>'); }
      else if (r.rank && r.rank <= 10) { st.textContent = `You placed #${r.rank}!`; celebrate('TOP 10!'); }
      else st.textContent = r.rank ? `Submitted — rank #${r.rank}.` : 'Submitted!';
      $('sendScore').textContent = 'SENT ✓';
      Leaderboard.flushQueue();
    } catch (e) {
      submitted = false; $('sendScore').disabled = false; $('sendScore').textContent = 'RETRY ➜';
      st.className = 'err';
      if (/rejected|bad|too fast|over time|early|finished|mismatch/i.test(e.message)) st.textContent = 'Score rejected by the server: ' + e.message;
      else { Leaderboard.queue(lastPayload); st.textContent = 'Could not reach the leaderboard. Saved — it will retry automatically next time. (' + e.message + ')'; }
    }
  }
  return { open, send };
})();

/* ======================= Wiring ======================= */
function goMenu() { Game.quit(); show('menu'); renderMenuStats(); refreshMenuLb(); }
let settingsReturn = 'menu';
function openSettings(from) { settingsReturn = from; Settings.render(); show('settings'); if (from === 'game') $('pause').classList.remove('on'); }
function bind() {
  $('playBtn').onclick = () => Game.start();
  $('againBtn').onclick = () => Game.start();
  $('overMenuBtn').onclick = goMenu;
  $('settingsBtn').onclick = () => { Audio.init(); Audio.sfx('ui'); openSettings('menu'); };
  $('pSettingsBtn').onclick = () => openSettings('game');
  $('setDone').onclick = () => { Audio.sfx('ui'); if (settingsReturn === 'game') { show('game'); $('pause').classList.add('on'); } else goMenu(); };
  $('howBtn').onclick = () => { $('how').classList.add('on'); $('howClose').focus(); };
  $('howClose').onclick = () => $('how').classList.remove('on');
  $('pauseBtn').onclick = () => Game.pause();
  $('resumeBtn').onclick = () => Game.resume();
  $('restartBtn').onclick = () => { Game.quit(); Game.start(); };
  $('quitBtn').onclick = goMenu;
  $('undo').onclick = () => Game.undo();
  $('submit').onclick = () => Game.submit();
  $('sendScore').onclick = () => GameOver.send();
  $('nick').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') GameOver.send(); });
  $('nick').addEventListener('input', e => { const s = sanitizeNick(e.target.value); if (s !== e.target.value.toUpperCase().trim()) e.target.value = s; });
  addEventListener('keydown', e => { if (e.target.tagName === 'INPUT') return; if ($('game').classList.contains('on')) Game.key(e); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) Game.pause(); });
  addEventListener('blur', () => Game.pause());
  addEventListener('online', () => Leaderboard.flushQueue());
}

(async function boot() {
  Stats.load(); Settings.load(); bind(); renderMenuStats();
  $('playBtn').disabled = true; $('playBtn').textContent = 'LOADING…';
  try { await loadDictionary(); $('playBtn').disabled = false; $('playBtn').textContent = '▶ PLAY'; }
  catch (e) { $('playBtn').textContent = 'BROWSER NOT SUPPORTED'; console.error(e); }
  refreshMenuLb(); Leaderboard.flushQueue();
  window.WT = { Game, Core, get DICT() { return DICT; }, Settings, Stats, Leaderboard };   // debug/test hook
})();
})();
