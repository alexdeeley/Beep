import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ctx, HASH, MAGNET, ORIGIN, PASSWORD, setup, type Harness } from '../helpers/env';
import { MULTI, SINGLE } from '../fixtures/torrents';
import * as login from '@/app/api/auth/login/route';
import * as logout from '@/app/api/auth/logout/route';
import * as torrents from '@/app/api/torrents/route';
import * as one from '@/app/api/torrents/[hash]/route';
import * as pause from '@/app/api/torrents/[hash]/pause/route';
import * as resume from '@/app/api/torrents/[hash]/resume/route';
import * as link from '@/app/api/torrents/[hash]/link/route';
import * as status from '@/app/api/status/route';
import * as health from '@/app/api/health/route';
import * as dl from '@/app/dl/[token]/route';
import { signLink } from '@/lib/signing';
import { loadConfig } from '@/lib/config';
import { loginLimiter } from '@/lib/auth';
import { readNotices } from '@/lib/notices';

let h: Harness;
beforeAll(async () => { h = await setup({ metadataMs: 100, bytesPerSecond: 1024 * 1024 }); });
afterAll(async () => { await h.close(); });
afterEach(async () => { await fetch(`${h.mock.url}/__mock/reset`, { method: 'POST' }); loginLimiter.reset(); fs.rmSync(path.join(h.data, 'notices.json'), { force: true }); });

const post = (p: string, body?: unknown, init: Parameters<Harness['req']>[1] = {}) =>
  h.req(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), ...init });
const body = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const formWith = (buf: Buffer, name = 'x.torrent') => { const fd = new FormData(); fd.append('file', new Blob([new Uint8Array(buf)]), name); return fd; };
const addMagnet = (hash = HASH) => torrents.POST(post('/api/torrents', { magnet: MAGNET(hash) }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sixMB = 6 * 1024 * 1024;

describe('authentication', () => {
  it('requires a session on every API route except login and health', async () => {
    const noAuth = { auth: false };
    const checks: Array<Promise<Response>> = [
      torrents.GET(h.req('/api/torrents', noAuth)),
      torrents.POST(post('/api/torrents', { magnet: MAGNET() }, noAuth)),
      status.GET(h.req('/api/status', noAuth)),
      one.GET(h.req(`/api/torrents/${HASH}`, noAuth), ctx({ hash: HASH })),
      one.DELETE(h.req(`/api/torrents/${HASH}`, { method: 'DELETE', auth: false }), ctx({ hash: HASH })),
      pause.POST(post(`/api/torrents/${HASH}/pause`, undefined, noAuth), ctx({ hash: HASH })),
      resume.POST(post(`/api/torrents/${HASH}/resume`, undefined, noAuth), ctx({ hash: HASH })),
      link.POST(post(`/api/torrents/${HASH}/link`, {}, noAuth), ctx({ hash: HASH })),
    ];
    for (const r of await Promise.all(checks)) {
      expect(r.status).toBe(401);
      expect((await body(r)).error.code).toBe('UNAUTHORIZED');
    }
    expect(health.GET().status).toBe(200);
  });

  it('rejects a forged or expired session cookie', async () => {
    const r = await torrents.GET(h.req('/api/torrents', { headers: { cookie: 'tb_session=not-a-real-token' }, auth: false }));
    expect(r.status).toBe(401);
  });

  it('logs in with the right password and sets a hardened cookie', async () => {
    const r = await login.POST(post('/api/auth/login', { password: PASSWORD }, { auth: false }));
    expect(r.status).toBe(200);
    const cookie = r.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^tb_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const session = cookie.split(';')[0]!;
    expect((await torrents.GET(h.req('/api/torrents', { headers: { cookie: session }, auth: false }))).status).toBe(200);
  });

  it('rejects a wrong password, then locks out after 5 failures with a wait message', async () => {
    const attempt = () => login.POST(post('/api/auth/login', { password: 'nope' }, { auth: false, headers: { 'x-forwarded-for': '5.5.5.5', 'content-type': 'application/json' } }));
    for (let i = 0; i < 5; i++) {
      const r = await attempt();
      expect(r.status).toBe(401);
      expect((await body(r)).error.message).toMatch(/not right/);
    }
    const locked = await attempt();
    expect(locked.status).toBe(429);
    expect((await body(locked)).error.message).toMatch(/Try again in \d+ minutes?/);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(800);
    // even the right password is refused while locked out
    const right = await login.POST(post('/api/auth/login', { password: PASSWORD }, { auth: false, headers: { 'x-forwarded-for': '5.5.5.5', 'content-type': 'application/json' } }));
    expect(right.status).toBe(429);
    // another IP is unaffected
    const other = await login.POST(post('/api/auth/login', { password: PASSWORD }, { auth: false, headers: { 'x-forwarded-for': '6.6.6.6', 'content-type': 'application/json' } }));
    expect(other.status).toBe(200);
  });

  it('logout clears the cookie', async () => {
    const r = await logout.POST(post('/api/auth/logout'));
    expect(r.headers.get('set-cookie')).toMatch(/Max-Age=0/);
  });
});

describe('Origin check', () => {
  it('rejects state-changing requests from another origin, or with none', async () => {
    for (const origin of ['https://evil.example', 'null', null]) {
      const r = await torrents.POST(post('/api/torrents', { magnet: MAGNET() }, { origin }));
      expect(r.status).toBe(403);
      expect((await body(r)).error.code).toBe('BAD_ORIGIN');
    }
    const r = await login.POST(post('/api/auth/login', { password: PASSWORD }, { auth: false, origin: 'https://evil.example' }));
    expect(r.status).toBe(403);
    expect(h.mock.torrents.size).toBe(0);
  });
});

describe('adding', () => {
  it('adds a magnet link and returns its hash', async () => {
    const r = await addMagnet();
    expect(r.status).toBe(201);
    expect((await body(r)).hash).toBe(HASH);
    const list = await body(await torrents.GET(h.req('/api/torrents')));
    expect(list.downloads).toHaveLength(1);
    expect(list.downloads[0]).toMatchObject({ hash: HASH, name: 'Test ISO' });
  });

  it('adds a .torrent file, computing the hash and refusing duplicates', async () => {
    const r = await torrents.POST(h.req('/api/torrents', { method: 'POST', body: formWith(SINGLE.buf) }));
    expect(r.status).toBe(201);
    expect(await body(r)).toEqual({ hash: SINGLE.hash, name: 'hello.txt' });
    const again = await torrents.POST(h.req('/api/torrents', { method: 'POST', body: formWith(SINGLE.buf) }));
    expect(again.status).toBe(409);
    expect((await body(again)).error.code).toBe('ALREADY_ADDED');
  });

  it.each([
    ['not-a-magnet', /starts with/],
    ['magnet:?xt=urn:btih:zzz', /not valid/],
    ['', /./],
  ])('rejects the invalid magnet %j with a clear message', async (magnet, message) => {
    const r = await torrents.POST(post('/api/torrents', { magnet }));
    expect(r.status).toBe(400);
    expect((await body(r)).error.message).toMatch(message);
    expect(h.mock.torrents.size).toBe(0);
  });

  it('rejects a file that is not a torrent, an empty file, and a missing file', async () => {
    const notTorrent = await torrents.POST(h.req('/api/torrents', { method: 'POST', body: formWith(Buffer.from('just some text')) }));
    expect(notTorrent.status).toBe(400);
    expect((await body(notTorrent)).error.code).toBe('BAD_TORRENT');
    expect((await torrents.POST(h.req('/api/torrents', { method: 'POST', body: formWith(Buffer.alloc(0)) }))).status).toBe(400);
    const none = new FormData(); none.append('other', 'x');
    expect((await torrents.POST(h.req('/api/torrents', { method: 'POST', body: none }))).status).toBe(400);
    expect(h.mock.torrents.size).toBe(0);
  });

  it('rejects a .torrent file over 10 MB', async () => {
    const r = await torrents.POST(h.req('/api/torrents', { method: 'POST', body: formWith(Buffer.alloc(10 * 1024 * 1024 + 1)) }));
    expect(r.status).toBe(413);
  });

  it('refuses a .torrent file that is over the per-torrent limit, up front', async () => {
    const { encode } = await import('@/lib/bencode');
    const big = encode({ info: { length: 3 * 1024 ** 3, name: Buffer.from('huge.iso'), 'piece length': 16384, pieces: Buffer.alloc(20) } });
    const r = await torrents.POST(h.req('/api/torrents', { method: 'POST', body: formWith(big) }));
    expect(r.status).toBe(413);
    expect((await body(r)).error.message).toBe('Too big: 3.0 GB, limit is 2.0 GB.');
    expect(h.mock.torrents.size).toBe(0);
  });

  it('removes a magnet after its metadata arrives if it is too big, and says why', async () => {
    await fetch(`${h.mock.url}/__mock/config`, { method: 'POST', body: JSON.stringify({ magnetSize: 3 * 1024 ** 3, magnetFiles: [{ name: 'big/huge.iso', size: 3 * 1024 ** 3 }] }) });
    await addMagnet();
    expect(h.mock.torrents.size).toBe(1);
    await sleep(300); // metadata arrives
    const list = await body(await torrents.GET(h.req('/api/torrents')));
    expect(list.downloads).toEqual([]);
    expect(list.notices).toHaveLength(1);
    expect(list.notices[0].reason).toBe('Too big: 3.0 GB, limit is 2.0 GB.');
    expect(h.mock.torrents.size).toBe(0);
    expect(await readNotices(h.data)).toHaveLength(1);
    // dismissing the notice
    const dismiss = await one.DELETE(h.req(`/api/torrents/${HASH}`, { method: 'DELETE' }), ctx({ hash: HASH }));
    expect(dismiss.status).toBe(200);
    expect(await readNotices(h.data)).toHaveLength(0);
    await fetch(`${h.mock.url}/__mock/config`, { method: 'POST', body: JSON.stringify({ magnetSize: 64 * 1024 * 1024, magnetFiles: [{ name: 'Sample Linux ISO/linux.iso', size: 64 * 1024 * 1024 }] }) });
  });

  it('refuses everything when the engine is offline, with a 503', async () => {
    const h2 = await setup();
    await h2.mock.stop();
    const r = await torrents.GET(h2.req('/api/torrents'));
    expect(r.status).toBe(503);
    expect((await body(r)).error.code).toBe('ENGINE_OFFLINE');
    const s = await body(await status.GET(h2.req('/api/status')));
    expect(s.engine.reachable).toBe(false);
    fs.rmSync(h2.root, { recursive: true, force: true });
    // restore the shared harness environment for the remaining tests
    process.env.QBIT_URL = h.mock.url;
    Object.assign(process.env, h.env);
    const { resetConfigForTests } = await import('@/lib/config');
    const { resetQbitForTests } = await import('@/lib/http');
    resetConfigForTests(); resetQbitForTests();
  });
});

describe('managing downloads', () => {
  it('shows progress, then pause and resume work', async () => {
    await addMagnet();
    await sleep(500);
    let d = (await body(await torrents.GET(h.req('/api/torrents')))).downloads[0];
    expect(d.state).toBe('downloading');
    expect(d.speedBps).toBeGreaterThan(0);
    expect((await pause.POST(post(`/api/torrents/${HASH}/pause`), ctx({ hash: HASH }))).status).toBe(200);
    d = (await body(await torrents.GET(h.req('/api/torrents')))).downloads[0];
    expect(d.state).toBe('paused');
    expect((await resume.POST(post(`/api/torrents/${HASH}/resume`), ctx({ hash: HASH }))).status).toBe(200);
    d = (await body(await torrents.GET(h.req('/api/torrents')))).downloads[0];
    expect(['downloading', 'complete']).toContain(d.state);
  });

  it('reports a stalled download in plain words', async () => {
    await addMagnet();
    await sleep(300);
    await fetch(`${h.mock.url}/__mock/stall`, { method: 'POST', body: JSON.stringify({ hash: HASH, on: true }) });
    const d = (await body(await torrents.GET(h.req('/api/torrents')))).downloads[0];
    expect(d).toMatchObject({ state: 'stalled' });
    expect(d.message).toMatch(/No peers/);
  });

  it('cancel deletes the download and its files', async () => {
    await addMagnet();
    const r = await one.DELETE(h.req(`/api/torrents/${HASH}`, { method: 'DELETE' }), ctx({ hash: HASH }));
    expect(r.status).toBe(200);
    expect(h.mock.torrents.size).toBe(0);
  });

  it('validates the hash in the URL and only touches torrents in its own category', async () => {
    expect((await one.DELETE(h.req('/api/torrents/..%2Fetc', { method: 'DELETE' }), ctx({ hash: '../etc' }))).status).toBe(400);
    expect((await pause.POST(post('/api/torrents/xyz/pause'), ctx({ hash: 'xyz' }))).status).toBe(400);
    const other = 'e'.repeat(40);
    h.mock.torrents.set(other, { hash: other, name: 'foreign', category: 'movies', save_path: '/elsewhere', size: 1, progress: 0.5, paused: false, addedAt: Date.now(), metaUntil: 0, files: [], completedAt: null, stalled: false, errored: false });
    for (const call of [
      one.GET(h.req(`/api/torrents/${other}`), ctx({ hash: other })),
      pause.POST(post(`/api/torrents/${other}/pause`), ctx({ hash: other })),
      one.DELETE(h.req(`/api/torrents/${other}`, { method: 'DELETE' }), ctx({ hash: other })),
    ]) expect((await call).status).toBe(404);
    expect(h.mock.torrents.has(other)).toBe(true);
    const list = await body(await torrents.GET(h.req('/api/torrents')));
    expect(list.downloads).toEqual([]);
  });

  it('reports status: engine, disk, quota and counts', async () => {
    await addMagnet();
    await sleep(300);
    const s = await body(await status.GET(h.req('/api/status')));
    expect(s.engine).toMatchObject({ reachable: true });
    expect(s.disk.freeBytes).toBeGreaterThan(0);
    expect(s.quota.quotaBytes).toBe(5 * 1024 ** 3);
    expect(s.quota.usedBytes).toBe(64 * 1024 * 1024);
    expect(s.active).toBe(1);
  });
});

describe('save links and /dl streaming', () => {
  const FILE = 3 * 1024 * 1024 + 123;
  const sample = (start: number, end: number) => Buffer.from(Array.from({ length: end - start + 1 }, (_, i) => ((start + i) % (1 << 20)) % 251));
  const token = (payload: Parameters<typeof signLink>[1]) => signLink(loadConfig(h.env).linkSecret, payload);
  const exp = () => Math.floor(Date.now() / 1000) + 600;
  const get = (t: string, headers: Record<string, string> = {}, method = 'GET') =>
    (method === 'HEAD' ? dl.HEAD : dl.GET)(new Request(`${ORIGIN}/dl/${t}`, { method, headers }), ctx({ token: t }));

  const single = () => h.mock.addComplete({ hash: HASH, name: 'Café – 日本語.mp4', files: [{ name: 'Café – 日本語.mp4', size: FILE }] });

  it('refuses to make a link for something that is not finished', async () => {
    await addMagnet();
    const r = await link.POST(post(`/api/torrents/${HASH}/link`, { fileIndex: 0 }), ctx({ hash: HASH }));
    expect(r.status).toBe(409);
  });

  it('makes a signed link that expires, and the link needs no session cookie', async () => {
    single();
    const r = await link.POST(post(`/api/torrents/${HASH}/link`, { fileIndex: 0 }), ctx({ hash: HASH }));
    const { url, expiresAt } = await body(r);
    expect(url).toMatch(/^https:\/\/box\.test\/dl\/[\w-]+\.[\w-]+$/);
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(59 * 60e3);
    const res = await get(url.split('/dl/')[1]); // no cookie anywhere
    expect(res.status).toBe(200);
  });

  it('streams the whole file with the right headers, including a non-ASCII filename', async () => {
    single();
    const res = await get(token({ h: HASH, f: 0, exp: exp() }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe(String(FILE));
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('content-type')).toBe('application/octet-stream'); // see DECISIONS.md
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    const cd = res.headers.get('content-disposition')!;
    expect(cd).toMatch(/^attachment; filename="[\x20-\x7e]+"; filename\*=UTF-8''/);
    expect(decodeURIComponent(cd.split("UTF-8''")[1]!)).toBe('Café – 日本語.mp4');
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.length).toBe(FILE);
    expect(buf.subarray(0, 600).equals(sample(0, 599))).toBe(true);
    expect(buf.subarray(FILE - 600).equals(sample(FILE - 600, FILE - 1))).toBe(true);
  });

  it('serves Range requests: 206 with Content-Range and exactly those bytes', async () => {
    single();
    const t = token({ h: HASH, f: 0, exp: exp() });
    const res = await get(t, { range: 'bytes=1000-1999' });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe(`bytes 1000-1999/${FILE}`);
    expect(res.headers.get('content-length')).toBe('1000');
    expect(Buffer.from(await res.arrayBuffer()).equals(sample(1000, 1999))).toBe(true);
    const tail = await get(t, { range: 'bytes=-500' });
    expect(tail.headers.get('content-range')).toBe(`bytes ${FILE - 500}-${FILE - 1}/${FILE}`);
    expect(Buffer.from(await tail.arrayBuffer()).equals(sample(FILE - 500, FILE - 1))).toBe(true);
    const open = await get(t, { range: `bytes=${FILE - 10}-` });
    expect(open.status).toBe(206);
    expect(open.headers.get('content-length')).toBe('10');
    await open.arrayBuffer();
    const bad = await get(t, { range: `bytes=${FILE + 5}-` });
    expect(bad.status).toBe(416);
    expect(bad.headers.get('content-range')).toBe(`bytes */${FILE}`);
  });

  it('answers HEAD without a body', async () => {
    single();
    const res = await get(token({ h: HASH, f: 0, exp: exp() }), {}, 'HEAD');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe(String(FILE));
    expect(await res.text()).toBe('');
  });

  it('shows a friendly page for expired links and a refusal for tampered ones', async () => {
    single();
    const expired = await get(token({ h: HASH, f: 0, exp: Math.floor(Date.now() / 1000) - 5 }));
    expect(expired.status).toBe(410);
    expect(await expired.text()).toMatch(/This link has expired\. Open Torrent Box to get a new one\./);
    const good = token({ h: HASH, f: 0, exp: exp() });
    const tampered = good.replace(/.$/, good.endsWith('A') ? 'B' : 'A');
    expect((await get(tampered)).status).toBe(403);
    expect((await get('garbage')).status).toBe(403);
  });

  it('404s for a torrent that has been deleted or is not finished', async () => {
    expect((await get(token({ h: 'c'.repeat(40), f: 0, exp: exp() }))).status).toBe(404);
    await addMagnet('d'.repeat(40));
    expect((await get(token({ h: 'd'.repeat(40), f: 0, exp: exp() }))).status).toBe(404);
  });

  it('never serves a file that resolves outside the downloads folder (traversal in the engine file list, or a symlink)', async () => {
    const outsideDir = fs.mkdtempSync(path.join(h.root, 'outside-'));
    fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'top secret');
    const t = h.mock.addComplete({ hash: HASH, name: 'sneaky', files: [{ name: 'sneaky/ok.txt', size: 10 }, { name: '../../outside-escape.txt', size: 10 }] });
    fs.symlinkSync(path.join(outsideDir, 'secret.txt'), path.join(h.downloads, 'torrentbox', 'sneaky', 'link.txt'));
    t.files.push({ name: 'sneaky/link.txt', size: 10 });
    const traversal = await get(token({ h: HASH, f: 1, exp: exp() }));
    expect(traversal.status).toBe(404);
    const symlink = await get(token({ h: HASH, f: 2, exp: exp() }));
    expect(symlink.status).toBe(404);
    expect(await symlink.text()).not.toMatch(/top secret/);
    const zip = await get(token({ h: HASH, f: 'zip', exp: exp() }));
    expect(zip.status).toBe(404);
  });

  it('multi-file torrents: per-file links and a streamed zip with every file in it', async () => {
    h.mock.addComplete({ hash: HASH, name: 'myset', files: [{ name: 'myset/a/one.bin', size: 5000 }, { name: 'myset/two.txt', size: 3000 }] });
    const detail = await body(await one.GET(h.req(`/api/torrents/${HASH}`), ctx({ hash: HASH })));
    expect(detail.files.map((f: { name: string }) => f.name)).toEqual(['myset/a/one.bin', 'myset/two.txt']);
    const { url } = await body(await link.POST(post(`/api/torrents/${HASH}/link`, { fileIndex: 1 }), ctx({ hash: HASH })));
    const second = await get(url.split('/dl/')[1]);
    expect(second.headers.get('content-length')).toBe('3000');
    await second.arrayBuffer();
    // a multi-file torrent needs an explicit choice
    expect((await link.POST(post(`/api/torrents/${HASH}/link`, {}), ctx({ hash: HASH }))).status).toBe(400);
    expect((await link.POST(post(`/api/torrents/${HASH}/link`, { fileIndex: 9 }), ctx({ hash: HASH }))).status).toBe(400);
    const zipUrl = (await body(await link.POST(post(`/api/torrents/${HASH}/link`, { zip: true }), ctx({ hash: HASH })))).url;
    const zip = await get(zipUrl.split('/dl/')[1]);
    expect(zip.status).toBe(200);
    expect(zip.headers.get('content-type')).toBe('application/zip');
    expect(zip.headers.get('content-disposition')).toMatch(/myset\.zip/);
    const z = Buffer.from(await zip.arrayBuffer());
    expect(z.subarray(0, 4).toString('hex')).toBe('504b0304'); // PK\x03\x04
    expect(z.includes(Buffer.from('myset/a/one.bin'))).toBe(true);
    expect(z.includes(Buffer.from('myset/two.txt'))).toBe(true);
    expect(z.length).toBeGreaterThanOrEqual(8000); // stored, not compressed
    expect(z.length).toBeLessThan(8000 + 1000);
  });
});

describe('multi-file fixture torrent', () => {
  it('is accepted by the add route', async () => {
    const r = await torrents.POST(h.req('/api/torrents', { method: 'POST', body: formWith(MULTI.buf, 'set.torrent') }));
    expect(r.status).toBe(201);
    expect((await body(r)).hash).toBe(MULTI.hash);
  });
});

void sixMB;
