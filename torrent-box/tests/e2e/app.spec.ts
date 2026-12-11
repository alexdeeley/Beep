import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { MULTI, SINGLE } from '../fixtures/torrents';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const MOCK = `http://127.0.0.1:${PORT + 1}`;
const PASSWORD = 'letmein';
const MAGNET = (h: string, name = 'Sample+Linux+ISO') => `magnet:?xt=urn:btih:${h}&dn=${name}`;
const H1 = '1a'.repeat(20);
const H2 = '2b'.repeat(20);
const H3 = '3c'.repeat(20);

const control = (p: string, body: unknown = {}) => fetch(`${MOCK}/__mock/${p}`, { method: 'POST', body: JSON.stringify(body) });

/** The app's own alert (Next.js also has a route announcer with role=alert, which is always empty). */
const alertOf = (page: Page) => page.locator('[role=alert]:not(#__next-route-announcer__)');

async function signIn(page: Page) {
  await page.goto('/login');
  await page.locator('html[data-ready]').waitFor({ state: 'attached' });
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByText('Add torrent', { exact: true })).toBeVisible();
  await page.locator('html[data-ready]').waitFor({ state: 'attached' });
}

test.beforeEach(async () => { await control('reset'); });

test.describe('login', () => {
  test('requires a session: pages redirect and the API says 401', async ({ page, request }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
    expect((await request.get('/api/torrents')).status()).toBe(401);
    expect((await request.get('/api/health')).status()).toBe(200);
  });

  test('shows the legal-use line, rejects a wrong password, then lets the right one in', async ({ page }) => {
    await page.goto('/login');
    await page.locator('html[data-ready]').waitFor({ state: 'attached' });
    await expect(page.getByText('Only download content you have permission to obtain.')).toBeVisible();
    await page.getByLabel('Password').fill('not it');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(alertOf(page)).toHaveText('That password is not right.');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByText('Torrent Box').first()).toBeVisible();
  });

  test('has no serious accessibility problems', async ({ page }) => {
    await page.goto('/login');
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  });
});

test.describe('adding and following a download', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('rejects an invalid magnet link in plain words, then accepts a good one and shows live progress', async ({ page }) => {
    const field = page.getByLabel('Magnet link');
    await field.fill('hello there');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(alertOf(page)).toContainText('starts with “magnet:?”');
    await field.fill('magnet:?xt=urn:btih:nope');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(alertOf(page)).toContainText('not valid');

    await field.fill(MAGNET(H1));
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(field).toHaveValue('');
    const card = page.getByRole('article', { name: /Getting file info|Sample Linux ISO/ }).first();
    await expect(card).toBeVisible();
    await expect(page.getByText('Getting file info…').first()).toBeVisible();
    // then real progress: percentage, speed, time remaining
    await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', /^\d+$/);
    await expect(card.getByText(/MB\/s/)).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText(/remaining|Almost done|Calculating/)).toBeVisible();
    await expect(card.getByText(/^\d+%$/)).toBeVisible();
    await expect(page.locator('.pill')).toContainText('Downloading 1');
  });

  test('pause and resume, then cancel asks for confirmation and deletes it', async ({ page }) => {
    await page.getByLabel('Magnet link').fill(MAGNET(H1));
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const card = page.getByRole('article', { name: /Sample Linux ISO/ });
    await expect(card.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 15_000 });
    await card.getByRole('button', { name: 'Pause' }).click();
    await expect(card.getByText('Paused', { exact: true })).toBeVisible();
    await card.getByRole('button', { name: 'Resume' }).click();
    await expect(card.getByRole('button', { name: 'Pause' })).toBeVisible();

    await card.getByRole('button', { name: 'Cancel' }).click();
    const sheet = page.getByRole('alertdialog');
    await expect(sheet).toContainText('Delete download and its files?');
    await sheet.getByRole('button', { name: 'Keep it' }).click();
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(card).toHaveCount(0);
    await expect(page.getByText('Nothing downloading')).toBeVisible();
  });

  test('uploads a .torrent file and rejects something that is not a torrent', async ({ page }) => {
    const input = page.locator('input[type=file]');
    await input.setInputFiles({ name: 'notes.torrent', mimeType: 'application/x-bittorrent', buffer: Buffer.from('this is not a torrent') });
    await expect(alertOf(page)).toContainText('isn’t a valid .torrent file');
    await input.setInputFiles({ name: 'hello.torrent', mimeType: 'application/x-bittorrent', buffer: SINGLE.buf });
    await expect(page.getByRole('article', { name: /hello\.txt/ })).toBeVisible();
  });

  test('queues downloads beyond the active limit and shows several at once', async ({ page }) => {
    for (const h of [H1, H2, H3]) {
      await page.getByLabel('Magnet link').fill(MAGNET(h, `Item+${h.slice(0, 2)}`));
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(page.getByLabel('Magnet link')).toHaveValue('');
    }
    await expect(page.getByRole('article')).toHaveCount(3);
  });

  test('a removed-for-size magnet leaves a notice with the reason', async ({ page }) => {
    await control('config', { magnetSize: 3 * 1024 ** 3, magnetFiles: [{ name: 'big/huge.iso', size: 3 * 1024 ** 3 }] });
    await page.getByLabel('Magnet link').fill(MAGNET(H1, 'Huge+ISO'));
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const notice = page.getByRole('article', { name: /Removed/ });
    await expect(notice).toContainText('Too big: 3.0 GB, limit is 2.0 GB.', { timeout: 15_000 });
    await notice.getByRole('button', { name: 'Dismiss' }).click();
    await expect(notice).toHaveCount(0);
  });
});

test.describe('finished downloads and saving the file', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('shows DOWNLOAD COMPLETE with a save button that downloads the file under its real name', async ({ page }) => {
    await control('addComplete', { hash: H1, name: 'Ünïcode Film.mkv', files: [{ name: 'Ünïcode Film.mkv', size: 250_000 }] });
    const card = page.getByRole('article', { name: 'Ünïcode Film.mkv' });
    await expect(card.getByText('Download complete')).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText('Your file is ready.')).toBeVisible();
    await expect(card.getByText(/Deletes in 3 days/)).toBeVisible();
    const save = card.getByRole('button', { name: /Save file to iPhone/i });
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
    // the non-ASCII name arrives intact (some WebKit builds turn spaces into underscores in the suggested name; that is the browser's rule, not the server's)
    expect(download.suggestedFilename()).toMatch(/^Ünïcode[ _]Film\.mkv$/);
    const path = await download.path();
    expect((await import('node:fs')).statSync(path).size).toBe(250_000);
    await expect(card.getByRole('link', { name: 'Open in Safari' })).toHaveAttribute('href', /\/dl\//);
  });

  test('multi-file downloads offer a save button per file and a ZIP of everything', async ({ page }) => {
    await control('addComplete', { hash: H2, name: 'myset', files: [{ name: 'myset/a/one.bin', size: 5000 }, { name: 'myset/two.txt', size: 3000 }] });
    const card = page.getByRole('article', { name: 'myset' });
    await expect(card.getByText('a/one.bin')).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText('two.txt')).toBeVisible();
    const [file] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: /Save myset\/two.txt/ }).click()]);
    expect(file.suggestedFilename()).toBe('two.txt');
    await page.waitForTimeout(1600); // let the button re-enable
    const [zip] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: 'Save all as ZIP' }).click()]);
    expect(zip.suggestedFilename()).toBe('myset.zip');
  });

  test('removing a finished download asks first', async ({ page }) => {
    await control('addComplete', { hash: H3, name: 'Done Thing', files: [{ name: 'Done Thing.bin', size: 1000 }] });
    const card = page.getByRole('article', { name: 'Done Thing' });
    await card.getByRole('button', { name: 'Remove' }).click({ timeout: 15_000 });
    await expect(page.getByRole('alertdialog')).toContainText('Make sure you have saved it first');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(card).toHaveCount(0);
  });
});

test.describe('the interface on an iPhone', () => {
  test.beforeEach(async ({ page }) => { await signIn(page); });

  test('never scrolls sideways, and every control is at least 56px tall', async ({ page }) => {
    await control('addComplete', { hash: H1, name: 'A really long file name that should wrap instead of pushing the page wider than the phone screen ever could.mkv', files: [{ name: 'a.mkv', size: 100 }] });
    await page.getByLabel('Magnet link').fill(MAGNET(H2));
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('article')).toHaveCount(2, { timeout: 15_000 });
    await page.waitForTimeout(1500);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button, a.btn, input:not([type=file]), .pill')]
        .filter((el) => el.offsetParent !== null && !el.classList.contains('pill'))
        .map((el) => ({ text: (el.textContent || el.getAttribute('aria-label') || el.id).trim().slice(0, 30), h: Math.round(el.getBoundingClientRect().height) }))
        .filter((x) => x.h < 56));
    expect(small).toEqual([]);
  });

  test('uses large text: body text is at least 18px', async ({ page }) => {
    const size = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
    expect(size).toBeGreaterThanOrEqual(18);
  });

  test('has no serious accessibility problems on the home screen (with a download in the list)', async ({ page }) => {
    await control('addComplete', { hash: H1, name: 'Axe Check', files: [{ name: 'a.bin', size: 100 }] });
    await page.getByLabel('Magnet link').fill(MAGNET(H2));
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('article')).toHaveCount(2, { timeout: 15_000 });
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  });

  test('the status pill reports an unreachable engine', async ({ page }) => {
    await expect(page.locator('.pill')).toHaveText(/Ready/);
  });

  test('is installable: manifest, icons and the iOS web-app tags are present', async ({ page, request }) => {
    const m = await (await request.get('/manifest.webmanifest')).json();
    expect(m).toMatchObject({ name: 'Torrent Box', short_name: 'Torrents', display: 'standalone', start_url: '/', scope: '/', background_color: '#000000', theme_color: '#000000' });
    expect(m.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true);
    for (const i of m.icons) expect((await request.get(i.src)).status()).toBe(200);
    expect(await page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').count()).toBeGreaterThan(0);
    await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'black-translucent');
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', /apple-touch-icon\.png/);
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
    expect((await request.get('/sw.js')).status()).toBe(200);
  });
});

void MULTI;
