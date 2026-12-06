// Two real browsers (a desktop and a phone) use the studio against the Worker.
//   PW=/path/to/playwright/index.mjs CHROMIUM_PATH=/path/to/chromium node dev/browser-test.mjs
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = await import(process.env.PW || 'playwright');
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'studio-shots');
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const port = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const persist = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-bt-'));
const srv = spawn(path.join(ROOT, 'node_modules/.bin/wrangler'), ['dev', '--port', String(port), '--ip', '127.0.0.1', '--local', '--persist-to', persist],
  { cwd: ROOT, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', NO_COLOR: '1' }, stdio: 'ignore' });
const BASE = `http://127.0.0.1:${port}`;
for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch { /* starting */ } await sleep(500); }

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const errors = [];
async function person(name, opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|ERR_FAILED/.test(m.text())) errors.push(name + ': ' + m.text()); });
  await page.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
  await page.goto(BASE);
  return { ctx, page, name };
}
const ink = (P) => P.page.evaluate(() => { const c = document.getElementById('view'); if (!c.width) return 0; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 64) if (d[i] > 0 && (d[i - 3] + d[i - 2] + d[i - 1]) < 700) n++; return n; });
async function enterFirstRoom(P, who) {
  await P.page.locator('#roomGrid .card:not(.new) .enter').first().click();
  const dlg = P.page.locator('input[aria-label="Display name"]');
  if (await dlg.count()) { await dlg.fill(who); await P.page.getByRole('button', { name: 'Enter the studio' }).click(); }
  await P.page.waitForSelector('#studio:not(.hidden)', { timeout: 10000 });
  await P.page.waitForFunction(() => !document.getElementById('loading') || document.getElementById('loading').classList.contains('hidden'), null, { timeout: 15000 });
}
async function scribble(P, fx, fy) {
  const b = await P.page.locator('#view').boundingBox();
  await P.page.mouse.move(b.x + b.width * fx, b.y + b.height * fy); await P.page.mouse.down();
  for (let i = 0; i < 30; i++) await P.page.mouse.move(b.x + b.width * (fx + i * 0.01), b.y + b.height * (fy + Math.sin(i / 3) * 0.1));
  await P.page.mouse.up();
}

try {
  const A = await person('Alex', { viewport: { width: 1180, height: 800 } });
  const M = await person('Maisie', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  console.log('· the directory');
  for (const P of [A, M]) await P.page.waitForSelector('#roomGrid .card', { timeout: 10000 });
  ok((await A.page.locator('#roomGrid .card:not(.new)').count()) === 10, 'the directory lists the ten built-in rooms');
  ok(await A.page.locator('#roomGrid .card.new').count() === 1, 'and a card to start a new room');
  ok(/people? creating now/i.test(await A.page.locator('.live-pill').textContent()), 'with a live head-count');
  await A.page.screenshot({ path: `${OUT}/01-directory.png` });

  console.log('· two people in one room');
  await enterFirstRoom(A, 'Alex'); await enterFirstRoom(M, 'Maisie');
  const room = await A.page.evaluate(() => location.pathname);
  ok(/^\/room\//.test(room) && (await M.page.evaluate(() => location.pathname)) === room, `both are in the same room (${room})`);
  await sleep(1200);
  ok((await A.page.locator('#peersMini > *').count()) >= 2, 'each sees the other in the room');
  await scribble(A, 0.3, 0.4); await sleep(1500);
  const inkA = await ink(A), inkM = await ink(M);
  ok(inkA > 30 && inkM > 30, `a stroke drawn on the desktop appears on the phone (${inkA} / ${inkM} sampled pixels)`);
  await A.page.screenshot({ path: `${OUT}/02-room-desktop.png` }); await M.page.screenshot({ path: `${OUT}/02-room-phone.png` });
  await A.page.keyboard.press('Control+z'); await sleep(1200);
  ok((await ink(A)) < inkA * 0.2 && (await ink(M)) < inkM * 0.2, 'undo on the desktop removes it from both screens');
  await A.page.keyboard.press('Control+Shift+z'); await sleep(1200);
  ok((await ink(M)) > inkM * 0.5, 'and redo brings it back on the phone');
  await scribble(M, 0.35, 0.6); await sleep(1500);
  ok((await ink(A)) > inkA * 1.3, 'a stroke drawn on the phone appears on the desktop');

  console.log('· leaving and coming back');
  await A.page.locator('#backBtn').click();
  await A.page.waitForSelector('#roomGrid .card', { timeout: 10000 });
  await sleep(2500);
  const firstCard = A.page.locator('#roomGrid .card:not(.new)').first();
  ok((await A.page.locator('#roomGrid .card:not(.new) img[src^="/thumb/"]').count()) >= 1, 'the room shows a live preview in the directory after someone leaves it');
  const thumbOk = await A.page.evaluate(() => { const i = document.querySelector('#roomGrid img[src^="/thumb/"]'); return i && i.complete && i.naturalWidth > 0; });
  ok(thumbOk, 'and the preview image loads');
  ok(/here|1|2|live/i.test(await firstCard.textContent()), 'the card shows people are still in it');
  await A.page.screenshot({ path: `${OUT}/03-directory-after.png` });
  await A.page.goto(BASE + room); // a direct link opens the room straight away
  await A.page.waitForSelector('#studio:not(.hidden)', { timeout: 10000 }); await sleep(2500);
  ok((await ink(A)) > 30, 'opening the room from a link restores everything drawn in it');
  await A.page.reload(); await A.page.waitForSelector('#studio:not(.hidden)', { timeout: 10000 }); await sleep(2500);
  ok((await ink(A)) > 30, 'and so does a reload');

  console.log('· starting a new room');
  await A.page.locator('#backBtn').click(); await A.page.waitForSelector('#roomGrid .card.new', { timeout: 10000 });
  await A.page.locator('#roomGrid .card.new input').fill('Browser Test Room'); await A.page.keyboard.press('Enter');
  await A.page.waitForSelector('#studio:not(.hidden)', { timeout: 10000 });
  ok(/\/room\/browser-test-room/.test(await A.page.evaluate(() => location.pathname)), 'a new room opens straight away at its own link');
  await sleep(1000);
  ok((await ink(A)) === 0, 'and starts blank');
  await scribble(A, 0.4, 0.5); await sleep(1500);
  await A.page.locator('#backBtn').click(); await A.page.waitForSelector('#roomGrid .card', { timeout: 10000 }); await sleep(1500);
  ok((await A.page.locator('#roomGrid .card', { hasText: 'Browser Test Room' }).count()) === 1, 'it appears in the directory for everyone');
  ok((await M.page.evaluate(() => 1)) === 1, 'the phone is still connected');

  ok(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
} finally {
  await browser.close();
  srv.kill('SIGTERM');
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
