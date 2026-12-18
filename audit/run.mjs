// Deeley.org site audit: loads every published page in a real browser (phone and desktop), pokes it, and records what happened.
//   node audit/run.mjs [--only substring] [--limit N] [--profile mobile|desktop]
// Needs Playwright (npm i playwright, or set PW=/path/to/playwright/index.mjs) and sharp (optional, for blank-page detection).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const dist = path.join(repo, 'site', 'dist');
const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
const pagesArg = arg('pages'), merge = process.argv.includes('--merge'), only = arg('only'), limit = Number(arg('limit') || 0), onlyProfile = arg('profile');
const CONC = Number(arg('conc') || 4);

async function load(spec, fallbacks) {
  for (const s of [spec, ...fallbacks]) { if (!s) continue; try { return await import(s.startsWith('/') ? pathToFileURL(s).href : s); } catch { /* try next */ } }
  return null;
}
const pw = await load(process.env.PW, ['playwright', '/opt/node-tools/node_modules/playwright/index.mjs', path.join(repo, 'torrent-box/node_modules/playwright/index.mjs')]);
if (!pw) throw new Error('Playwright not found: npm i playwright, or set PW');
const { chromium } = pw.chromium ? pw : pw.default;
const sharpMod = await load(null, ['sharp', path.join(repo, 'torrent-box/node_modules/sharp/lib/index.js')]);
const sharp = sharpMod ? sharpMod.default : null;

// ---- static server for the published site -------------------------------------------------------------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(dist, p);
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// ---- inventory ---------------------------------------------------------------------------------------------
const apps = JSON.parse(fs.readFileSync(path.join(repo, 'apps.json'), 'utf8'));
const byPath = new Map(apps.map((a) => [a.path, a]));
const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'thumbnails' && e.name !== 'node_modules') walk(f, out); } else if (e.name.endsWith('.html')) out.push(path.relative(dist, f)); } return out; };
let pages = walk(dist).sort();
if (only) pages = pages.filter((p) => p.includes(only));
if (pagesArg) { const want = new Set(pagesArg.split(',')); pages = pages.filter((p) => want.has(p)); }
if (limit) pages = pages.slice(0, limit);
const git = (file) => { try { return execFileSync('git', ['log', '-1', '--format=%cs', '--', file], { cwd: repo }).toString().trim(); } catch { return ''; } };

function staticFacts(rel) {
  const src = fs.readFileSync(path.join(dist, rel), 'utf8');
  const ext = [...new Set([...src.matchAll(/(?:src|href)=["'](https?:\/\/[^"'/]+)/g)].map((m) => m[1]).filter((h) => !/deeley\.org|w3\.org/.test(h)))];
  const rel2 = (rx) => rx.test(src);
  return {
    bytes: Buffer.byteLength(src), sha1: crypto.createHash('sha1').update(src).digest('hex'),
    title: (/<title[^>]*>([^<]*)/i.exec(src) || [])[1]?.trim() || '',
    viewportMeta: rel2(/<meta[^>]+name=["']viewport/i),
    backLink: rel2(/id=["']beep-back["']/) || rel2(/href=["'](?:\.\.\/)*(?:index\.html)?["']/i),
    usesAudio: rel2(/AudioContext|webkitAudioContext|new Audio\(|<audio|Tone\./),
    usesTone: rel2(/Tone(?:\.js|\.min\.js)|Tone\./),
    usesMic: rel2(/getUserMedia/), usesFile: rel2(/type=["']file["']/), usesStorage: rel2(/localStorage|indexedDB/),
    usesWebGL: rel2(/getContext\(["'](?:webgl|experimental-webgl|webgl2)/), usesWorker: rel2(/new Worker\(|audioWorklet/),
    reducedMotion: rel2(/prefers-reduced-motion/), flashWarning: rel2(/strobe|flashing|photosens|seizure/i),
    backend: rel2(/new WebSocket\(|fetch\(["'`]\/api|fetch\(["'`]\/(?:ws|rooms|scores)/),
    externalHosts: ext, lastChanged: git(rel === 'index.html' ? 'index.html' : rel),
  };
}

// ---- the page test ----------------------------------------------------------------------------------------
const PROFILES = {
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const instrument = fs.readFileSync(path.join(here, 'instrument.js'), 'utf8');

async function sig(page) {
  const buf = await page.screenshot({ type: 'png', animations: 'allow' }).catch(() => null);
  if (!buf) return null;
  const hash = crypto.createHash('md5').update(buf).digest('hex');
  if (!sharp) return { hash, px: null, stdev: null };
  const { data, info } = await sharp(buf).resize(48, 48, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const st = await sharp(buf).stats();
  return { hash, px: Array.from(data), stdev: st.channels.reduce((n, c) => n + c.stdev, 0) / st.channels.length };
}
const diff = (a, b) => (!a || !b || !a.px || !b.px ? 0 : a.px.reduce((n, v, i) => n + Math.abs(v - b.px[i]), 0) / a.px.length);

async function testPage(browser, rel, profile) {
  const url = `${BASE}/${rel.split(path.sep).map(encodeURIComponent).join('/')}`;
  const ctx = await browser.newContext({ ...PROFILES[profile], permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write'], serviceWorkers: 'block', acceptDownloads: false });
  await ctx.addInitScript(instrument);
  const page = await ctx.newPage();
  const R = { profile, status: null, loadMs: null, errors: [], consoleErrors: [], failed404: [], failedExternal: [], externalHosts: [], dialogs: 0, popups: 0, navigated: false, notes: [] };
  const origin = new URL(BASE).origin;
  page.on('pageerror', (e) => R.errors.push(String(e.message || e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') R.consoleErrors.push(m.text().slice(0, 200)); });
  page.on('dialog', (d) => { R.dialogs++; d.dismiss().catch(() => {}); });
  page.on('popup', (p) => { R.popups++; p.close().catch(() => {}); });
  page.on('response', (r) => { const u = r.url(); if (r.status() >= 400 && !u.endsWith('favicon.ico')) (u.startsWith(origin) ? R.failed404 : R.failedExternal).push(`${r.status()} ${u.slice(0, 120)}`); });
  page.on('requestfailed', (r) => { const u = r.url(); if (u.startsWith('data:') || u.startsWith('blob:')) return; const why = r.failure()?.errorText || ''; if (/ABORTED/.test(why)) return; (u.startsWith(origin) ? R.failed404 : R.failedExternal).push(`${why} ${u.slice(0, 120)}`); });
  const hosts = new Set(); page.on('request', (r) => { try { const u = new URL(r.url()); if (u.origin !== origin && /^https?:/.test(u.protocol)) hosts.add(u.host); } catch { /* ignore */ } });

  const t0 = Date.now();
  try {
    const resp = await page.goto(url, { waitUntil: 'load', timeout: 20000 });
    R.status = resp ? resp.status() : null;
  } catch (e) { R.notes.push('load: ' + String(e.message).split('\n')[0].slice(0, 100)); }
  R.loadMs = Date.now() - t0;
  const alive = () => !page.isClosed();
  try {
    await sleep(1200);
    const s0 = await sig(page); await sleep(700); const s1 = await sig(page);
    R.blank = !!s0 && s0.stdev !== null && s0.stdev < 1.5;
    R.animates = diff(s0, s1) > 0.35;
    const dom = await page.evaluate(() => ({
      text: (document.body?.innerText || '').trim().length, canvases: document.querySelectorAll('canvas').length, svgs: document.querySelectorAll('svg').length,
      buttons: document.querySelectorAll('button, [role=button], input[type=button], input[type=submit], summary').length,
      inputs: document.querySelectorAll('input, select, textarea').length, fileInput: !!document.querySelector('input[type=file]'),
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth, title: document.title,
    }));
    Object.assign(R, { dom });
    const aud0 = await page.evaluate(() => ({ ...window.__aud }));

    // --- poke it: taps, drags, keys, wheel, then every visible button
    const vp = page.viewportSize();
    const pts = [[.5, .5], [.25, .3], [.75, .7], [.5, .85], [.2, .8]];
    const pre = await sig(page);
    for (const [fx, fy] of pts) {
      if (!alive()) break;
      const x = vp.width * fx, y = vp.height * fy;
      if (profile === 'mobile') await page.touchscreen.tap(x, y).catch(() => {}); else await page.mouse.click(x, y).catch(() => {});
      await sleep(120);
    }
    const cdp = profile === 'mobile' ? await ctx.newCDPSession(page).catch(() => null) : null;
    for (const [dx, dy] of [[.7, 0], [-.7, 0], [0, -.5], [0, .5]]) {
      if (!alive()) break;
      const sx = vp.width * .5, sy = vp.height * .5, ex = sx + dx * vp.width * .4, ey = sy + dy * vp.height * .4;
      if (cdp) {
        // a real finger: touch events (a mouse drag does nothing on pages that only listen for touch)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy }] }).catch(() => {});
        for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: sx + (ex - sx) * i / 8, y: sy + (ey - sy) * i / 8 }] }).catch(() => {});
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }).catch(() => {});
      } else {
        await page.mouse.move(sx, sy).catch(() => {}); await page.mouse.down().catch(() => {});
        await page.mouse.move(ex, ey, { steps: 8 }).catch(() => {}); await page.mouse.up().catch(() => {});
      }
      await sleep(100);
    }
    const mid = await sig(page); // right after the taps and swipes, before the page can settle
    for (const k of ['Space', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyZ', 'KeyX']) { if (!alive()) break; await page.keyboard.press(k).catch(() => {}); await sleep(40); }
    await page.mouse.wheel(0, 300).catch(() => {});
    // buttons (not links): click up to 14 visible ones, newest first so start buttons get pressed
    const startUrl = page.url();
    let clicked = 0;
    const handles = await page.$$('button, [role=button], input[type=button], input[type=submit], summary').catch(() => []);
    for (const h of handles.slice(0, 40)) {
      if (!alive() || clicked >= 14) break;
      try {
        if (!(await h.isVisible()) || !(await h.isEnabled())) continue;
        await h.click({ timeout: 800, noWaitAfter: true, force: false }).catch(() => h.click({ timeout: 500, force: true, noWaitAfter: true }));
        clicked++; await sleep(150);
        if (page.url() !== startUrl) { R.navigated = true; await page.goto(url, { waitUntil: 'load', timeout: 15000 }).catch(() => {}); break; }
      } catch { /* detached or covered */ }
    }
    R.buttonsClicked = clicked;
    await sleep(900);
    const post = await sig(page);
    // A page that is still when left alone has reacted if ANY pixel changed; one that animates needs a clearer change.
    R.reactsToInput = R.animates ? diff(pre, post) > 0.6 || diff(pre, mid) > 0.25 : !!pre && ((!!mid && pre.hash !== mid.hash) || (!!post && pre.hash !== post.hash));
    const aud1 = await page.evaluate(() => ({ ...window.__aud })).catch(() => aud0);
    R.audio = { contexts: aud1.ctx, resumed: aud1.resumed, sourcesStarted: aud1.sources, media: aud1.media, maxRms: Number(aud1.maxRms.toFixed(5)), tone: aud1.tone, getUserMedia: aud1.gum, before: { contexts: aud0.ctx, maxRms: Number(aud0.maxRms.toFixed(5)) } };
    // --- resize / rotate
    if (alive()) {
      await page.setViewportSize({ width: vp.height, height: vp.width }).catch(() => {});
      await sleep(500);
      R.rotatedOverflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => null);
      const rot = await sig(page);
      R.blankAfterResize = !!rot && rot.stdev !== null && rot.stdev < 1.5 && !R.blank;
    }
  } catch (e) { R.notes.push('test: ' + String(e.message).split('\n')[0].slice(0, 120)); }
  R.externalHosts = [...hosts];
  await ctx.close().catch(() => {});
  return R;
}

// ---- run -------------------------------------------------------------------------------------------------
const browser = await chromium.launch({ executablePath: fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const outFile = path.join(here, 'results.json');
const outFile0 = path.join(here, 'results.json');
const results = merge && fs.existsSync(outFile0) ? JSON.parse(fs.readFileSync(outFile0, 'utf8')) : {};
const jobs = [];
for (const rel of pages) for (const profile of Object.keys(PROFILES)) if (!onlyProfile || onlyProfile === profile) jobs.push([rel, profile]);
let done = 0;
async function worker() {
  while (jobs.length) {
    const [rel, profile] = jobs.shift();
    const key = rel;
    if (merge && results[key]) results[key].runs[profile] = undefined;
    results[key] ??= { page: rel, facts: staticFacts(rel), listed: byPath.get(rel) ? { id: byPath.get(rel).id, name: byPath.get(rel).name, category: byPath.get(rel).category, added: byPath.get(rel).added } : null, runs: {} };
    try { results[key].runs[profile] = await Promise.race([testPage(browser, rel, profile), sleep(90000).then(() => ({ profile, timeout: true, errors: [], consoleErrors: [], failed404: [], failedExternal: [], notes: ['test timed out after 90 s'] }))]); }
    catch (e) { results[key].runs[profile] = { profile, errors: [], consoleErrors: [], failed404: [], failedExternal: [], notes: ['harness: ' + e.message.slice(0, 100)] }; }
    done++;
    if (done % 10 === 0) { process.stderr.write(`${done}/${pages.length * Object.keys(PROFILES).length}\n`); fs.writeFileSync(outFile, JSON.stringify(results)); }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
fs.writeFileSync(outFile, JSON.stringify(results));
await browser.close();
server.close();
console.log(`audited ${pages.length} pages -> audit/results.json`);
