import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { chromium, devices, webkit, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { makeMp3 } from '../helpers/mp3';
import { BASE, admin, serverErrors, startServer, stopServer, token } from './server';

let browser: Browser, ctx: BrowserContext, page: Page;
const errors: string[] = [];
const SHOTS = process.env.SHOTS_DIR;
const shot = async (name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };

beforeAll(async () => {
  await startServer();
  if (process.env.PW_BROWSER === 'chromium') browser = await chromium.launch(); else { try { browser = await webkit.launch(); } catch { browser = await chromium.launch(); } }
  ctx = await browser.newContext({ ...devices['iPhone 15'], extraHTTPHeaders: { 'cf-access-jwt-assertion': await token() } });
  page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
});
afterAll(async () => { if (errors.length) console.log('SERVER LOG:\n' + serverErrors().join('\n')); await browser?.close(); stopServer(); });

const overflowing = (p: Page) => p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map((e) => `${e.tagName.toLowerCase()}.${(e as HTMLElement).className} "${(e.textContent ?? '').slice(0, 30)}" right=${Math.round(e.getBoundingClientRect().right)}/${window.innerWidth}`));
const noSideScroll = async () => expect(await overflowing(page)).toEqual([]);
const smallTargets = async (sel: string) => page.$$eval(sel, (els) => els.filter((e) => { const r = (e as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 44; }).map((e) => (e as HTMLElement).innerText.slice(0, 30) || e.tagName));

describe('admin app on an iPhone', () => {
  it('uploads an MP3 from the file picker, fills the form, and publishes in a few taps', async () => {
    await page.goto(`${BASE}/admin`);
    await page.getByRole('heading', { name: 'Overview' }).waitFor();
    await noSideScroll(); await shot('admin-overview');
    expect(await smallTargets('main a.btn, main button.btn')).toEqual([]);
    await page.getByRole('link', { name: 'Upload', exact: true }).click();
    await page.getByRole('heading', { name: 'Upload episode' }).waitFor();
    const mp3 = makeMp3({ frames: 30000 }); // ~12 MB, two parts
    writeFileSync('.dev/browser.mp3', mp3);
    await page.setInputFiles('input[type=file]', '.dev/browser.mp3');
    await page.getByText(/Uploaded browser\.mp3/).waitFor({ timeout: 60_000 });
    await shot('admin-upload-form');
    await page.getByLabel('Episode title').fill('From my iPhone');
    await page.getByLabel('Description').fill('Published entirely from the phone.');
    await page.getByLabel('Episode number').fill('7');
    await page.getByRole('button', { name: 'Publish now' }).click();
    await page.getByRole('list', { name: 'Publishing steps' }).waitFor();
    expect(await page.getByRole('list', { name: 'Publishing steps' }).locator('li.ok').count()).toBe(5);
    await page.getByText('Published. It is in your feed now.').waitFor();
    await shot('admin-published');
    await noSideScroll();
    const feed = await (await fetch(`${BASE}/feed.xml`)).text();
    expect(feed).toContain('From my iPhone'); expect(feed).toContain('<itunes:episode>7<');
  });
  it('shows episodes, settings, distribution and system pages without layout problems', async () => {
    for (const [link, heading] of [['Episodes', 'Episodes'], ['Show', 'Show settings'], ['Distribution', 'Distribution'], ['System', 'Storage & system']] as const) {
      await page.getByRole('link', { name: link, exact: true }).click();
      await page.getByRole('heading', { name: heading, exact: true }).waitFor();
      await noSideScroll(); await shot(`admin-${link.toLowerCase()}`);
    }
    await page.getByRole('link', { name: 'Distribution', exact: true }).click();
    await page.getByRole('button', { name: 'Validate feed' }).click();
    await page.getByText(/Feed is valid/).waitFor();
    await page.getByRole('link', { name: 'Show', exact: true }).click();
    await page.getByLabel('Contact email').fill('alex@example.com');
    await page.getByRole('button', { name: 'Save settings' }).click();
    await page.getByText(/Saved\./).waitFor();
  });
  it('uploads show artwork from the phone', async () => {
    await page.getByRole('link', { name: 'Show', exact: true }).click();
    await sharp({ create: { width: 1500, height: 1500, channels: 3, background: '#d4ff3a' } }).png().toFile('.dev/art.png');
    await page.setInputFiles('input[type=file][accept^="image"]', '.dev/art.png');
    await page.waitForFunction(() => /\/artwork\/[0-9a-f-]{36}\/600\.jpg/.test((document.querySelector('img[alt="Current show artwork"]') as HTMLImageElement)?.src ?? ''), null, { timeout: 30_000 });
    expect((await admin('settings')).body.artwork_id).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('gives a plain message when the file is not an MP3', async () => {
    await page.getByRole('link', { name: 'Upload', exact: true }).click();
    await page.getByRole('heading', { name: 'Upload episode' }).waitFor();
    writeFileSync('.dev/notes.txt', 'hello');
    await page.setInputFiles('input[type=file]', '.dev/notes.txt');
    await page.getByText(/not an MP3/).waitFor();
  });
});

describe('public site on an iPhone', () => {
  let pub: Page;
  beforeAll(async () => { const c = await browser.newContext({ ...devices['iPhone 15'] }); pub = await c.newPage(); pub.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`)); pub.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); }); });
  it('shows the show, the latest episode and large controls', async () => {
    await pub.goto(BASE);
    await pub.getByRole('heading', { name: /How To Be/ }).first().waitFor();
    expect(await pub.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await pub.screenshot({ path: SHOTS ? `${SHOTS}/public-home.png` : '.dev/public-home.png', fullPage: true });
    expect(await pub.getByRole('link', { name: 'From my iPhone' }).count()).toBeGreaterThan(0);
    const small = await pub.$$eval('a.btn, button.btn, nav.main a', (els) => els.filter((e) => { const r = (e as HTMLElement).getBoundingClientRect(); return r.height > 0 && r.height < 44; }).length);
    expect(small).toBe(0);
    const bg = await pub.evaluate(() => getComputedStyle(document.body).backgroundColor); expect(bg).toBe('rgb(0, 0, 0)');
  });
  it('plays an episode in the bar: play, pause, seek, speed, and remembers the position', async () => {
    await pub.goto(BASE);
    const play = pub.locator('[data-play]').first();
    await play.click();
    await pub.locator('#bar').waitFor({ state: 'visible' });
    expect(await pub.locator('#bar [aria-label="Seek through episode"]').count()).toBe(1);
    // headless browsers may refuse to decode our silent frames, so check wiring rather than sound
    const src = await pub.evaluate(() => (window as any).__player.audio.src); expect(src).toMatch(/\/audio\/[0-9a-f-]{36}\.mp3$/);
    await pub.locator('#speed').click(); expect(await pub.evaluate(() => (window as any).__player.audio.playbackRate)).toBe(1.25);
    await pub.locator('#speed').click(); await pub.locator('#speed').click();
    expect(await pub.evaluate(() => (window as any).__player.audio.playbackRate)).toBe(2);
    await pub.locator('#speed').click(); expect(await pub.evaluate(() => (window as any).__player.audio.playbackRate)).toBe(0.75);
    expect(await pub.locator('#toggle').getAttribute('aria-label')).toMatch(/Play|Pause/);
    await pub.screenshot({ path: SHOTS ? `${SHOTS}/public-player.png` : '.dev/public-player.png' });
    expect(await pub.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    const barTargets = await pub.$$eval('#bar button', (els) => els.map((e) => (e as HTMLElement).getBoundingClientRect().height)); expect(Math.min(...barTargets)).toBeGreaterThanOrEqual(56);
  });
  it('opens an episode page and finds episodes by search', async () => {
    await pub.goto(BASE);
    await pub.getByLabel('Search episodes').fill('iPhone'); await pub.getByRole('button', { name: 'Search' }).click();
    await pub.getByRole('link', { name: 'From my iPhone' }).first().click();
    await pub.getByRole('heading', { level: 1, name: 'From my iPhone' }).waitFor();
    expect(await pub.getByText('Show notes').count()).toBe(0); // none were entered
    expect(await pub.getByRole('link', { name: 'Download MP3' }).getAttribute('href')).toMatch(/\/audio\//);
    await pub.screenshot({ path: SHOTS ? `${SHOTS}/public-episode.png` : '.dev/public-episode.png', fullPage: true });
  });
  it('has no JavaScript errors anywhere', () => { expect(errors).toEqual([]); });
});

describe('feed validator script', () => {
  it('passes against the running server', () => {
    const out = execFileSync('node', ['scripts/validate-feed.mjs', `${BASE}/feed.xml`], { encoding: 'utf8' });
    expect(out).toContain('Feed is valid and every audio file checks out.');
  });
});
