// Live test against a REAL qBittorrent (qbittorrent-nox). Skipped unless you run:  npm run test:live
//   - If QBIT_LIVE_URL is set, that engine is used (with QBIT_LIVE_USER / QBIT_LIVE_PASSWORD), for example the one started by
//     docker-compose.test.yml.
//   - Otherwise the test starts `qbittorrent-nox` from PATH in a temporary profile, seeded exactly like the qbit-init script does.
// It builds a small torrent whose content is already on disk, so the engine verifies it and reports it complete (no network
// or peers needed), then drives the app's own route handlers through the full flow, including a real /dl download.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { hash as argonHash } from '@node-rs/argon2';
import { encode } from '@/lib/bencode';
import { seedConf, desiredPreferences } from '@/lib/qbit-prefs';
import { loadConfig, resetConfigForTests } from '@/lib/config';
import { QbitClient } from '@/lib/qbittorrent';
import { resetQbitForTests } from '@/lib/http';
import { createSessionToken } from '@/lib/session';
import * as torrents from '@/app/api/torrents/route';
import * as one from '@/app/api/torrents/[hash]/route';
import * as pause from '@/app/api/torrents/[hash]/pause/route';
import * as resume from '@/app/api/torrents/[hash]/resume/route';
import * as link from '@/app/api/torrents/[hash]/link/route';
import * as dl from '@/app/dl/[token]/route';

const ORIGIN = 'https://live.test';
const RUN = process.env.LIVE === '1';
const haveBinary = spawnSync('qbittorrent-nox', ['--version']).status === 0 || !!process.env.QBIT_LIVE_URL;
const d = RUN && haveBinary ? describe : describe.skip;

let proc: ChildProcess | undefined;
let root = '';
let downloads = '';
let engineUrl = '';
let user = 'admin';
let pass = 'live-test-password-123';

const freePort = () => new Promise<number>((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => Promise<T | false>, ms = 30_000, what = 'condition'): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => false as const);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(300);
  }
}

beforeAll(async () => {
  if (!(RUN && haveBinary)) return;
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tb-live-')));
  downloads = process.env.QBIT_LIVE_DOWNLOADS ?? path.join(root, 'downloads');
  fs.mkdirSync(path.join(downloads, 'torrentbox'), { recursive: true });
  if (process.env.QBIT_LIVE_URL) {
    engineUrl = process.env.QBIT_LIVE_URL; user = process.env.QBIT_LIVE_USER ?? 'admin'; pass = process.env.QBIT_LIVE_PASSWORD ?? pass;
  } else {
    const port = await freePort();
    const confDir = path.join(root, 'profile', 'qBittorrent', 'config');
    fs.mkdirSync(confDir, { recursive: true });
    fs.writeFileSync(path.join(confDir, 'qBittorrent.conf'), seedConf(null, { username: user, password: pass }).text);
    proc = spawn('qbittorrent-nox', [`--profile=${path.join(root, 'profile')}`, `--webui-port=${port}`], { stdio: 'ignore' });
    engineUrl = `http://127.0.0.1:${port}`;
  }
  await until(async () => (await fetch(`${engineUrl}/api/v2/app/webapiVersion`)).status > 0, 30_000, 'qBittorrent to start');
}, 60_000);

afterAll(async () => {
  if (proc) {
    const exited = new Promise<void>((r) => proc!.once('exit', () => r()));
    proc.kill('SIGTERM');
    await Promise.race([exited, sleep(5000)]);
  }
  if (root && !process.env.QBIT_LIVE_DOWNLOADS) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

d('against a real qBittorrent', () => {
  const CONTENT = Buffer.alloc(300 * 1024 + 77);
  for (let i = 0; i < CONTENT.length; i++) CONTENT[i] = (i * 7 + 3) % 251;
  const PIECE = 16384;
  const info = (name: string) => {
    const pieces = Buffer.concat(Array.from({ length: Math.ceil(CONTENT.length / PIECE) }, (_, i) => createHash('sha1').update(CONTENT.subarray(i * PIECE, (i + 1) * PIECE)).digest()));
    return { length: CONTENT.length, name: Buffer.from(name), 'piece length': PIECE, pieces };
  };
  const infoHash = (name: string) => createHash('sha1').update(encode(info(name))).digest('hex');
  const NAME = 'Café Sample.bin';
  let env: Record<string, string>;
  let cookie: string;

  const req = (p: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('cookie', cookie);
    if ((init.method ?? 'GET') !== 'GET') headers.set('origin', ORIGIN);
    return new Request(`${ORIGIN}${p}`, { ...init, headers });
  };
  const ctx = <P extends Record<string, string>>(p: P) => ({ params: Promise.resolve(p) });

  beforeAll(async () => {
    env = {
      PUBLIC_URL: ORIGIN, APP_PASSWORD_HASH: await argonHash('x'.repeat(12)), SESSION_SECRET: randomBytes(32).toString('base64'), LINK_SECRET: randomBytes(32).toString('base64'),
      QBIT_URL: engineUrl, QBIT_USERNAME: user, QBIT_PASSWORD: pass, DOWNLOADS_DIR: downloads, DATA_DIR: path.join(root, 'data'), STORAGE_QUOTA_GB: '5', MIN_FREE_DISK_GB: '0', MAX_TORRENT_SIZE_GB: '2',
    };
    for (const [k, v] of Object.entries(env)) process.env[k] = v;
    resetConfigForTests(); resetQbitForTests();
    cookie = `tb_session=${await createSessionToken(loadConfig(env))}`;
    // what qbit-init "apply" does
    const cfg = loadConfig(env);
    const client = QbitClient.fromConfig(cfg);
    await client.setPreferences(desiredPreferences(cfg));
    await client.ensureCategory(cfg.managedDir);
  }, 60_000);

  it('signs in with the seeded password and reads the API version', async () => {
    const client = new QbitClient({ baseUrl: engineUrl, username: user, password: pass });
    expect(await client.webApiVersion()).toMatch(/^\d+\.\d+/);
    expect(await client.appVersion()).toMatch(/^v?\d+\.\d+/);
    const wrong = new QbitClient({ baseUrl: engineUrl, username: user, password: 'wrong-password' });
    await expect(wrong.webApiVersion()).rejects.toMatchObject({ code: 'ENGINE_AUTH' });
  });

  it('applies the preferences (queueing, ports, protections) and still accepts the login', async () => {
    const client = new QbitClient({ baseUrl: engineUrl, username: user, password: pass });
    const prefs = await client.preferences();
    expect(prefs.queueing_enabled).toBe(true);
    expect(prefs.max_active_downloads).toBe(3);
    expect(prefs.upnp).toBe(false);
    expect(prefs.bypass_local_auth).toBe(false);
    expect(prefs.save_path).toBe(path.join(downloads, 'torrentbox'));
  });

  it('adds a .torrent through the app, the engine verifies the content, and it shows as complete', async () => {
    fs.writeFileSync(path.join(downloads, 'torrentbox', NAME), CONTENT);
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array(encode({ info: info(NAME) }))]), 'live.torrent');
    const add = await torrents.POST(req('/api/torrents', { method: 'POST', body: fd }));
    expect(add.status).toBe(201);
    const { hash } = (await add.json()) as { hash: string };
    expect(hash).toBe(infoHash(NAME)); // our computed info-hash matches the engine's
    const done = await until(async () => {
      const list = (await (await torrents.GET(req('/api/torrents'))).json()) as { downloads: Array<{ hash: string; state: string; progress: number }> };
      const x = list.downloads.find((t) => t.hash === hash);
      return x?.state === 'complete' ? x : false;
    }, 45_000, 'the engine to verify the torrent');
    expect(done.progress).toBe(1);
    const detail = (await (await one.GET(req(`/api/torrents/${hash}`), ctx({ hash }))).json()) as { files: Array<{ index: number; name: string; sizeBytes: number }>; completedAt: string; deletesAt: string };
    expect(detail.files).toEqual([{ index: 0, name: NAME, sizeBytes: CONTENT.length }]);
    expect(Date.parse(detail.deletesAt) - Date.parse(detail.completedAt)).toBe(72 * 3600e3);
  }, 90_000);

  it('makes a signed link and streams the real file, with a Range request', async () => {
    const hash = infoHash(NAME);
    const { url } = (await (await link.POST(req(`/api/torrents/${hash}/link`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fileIndex: 0 }) }), ctx({ hash }))).json()) as { url: string };
    const token = url.split('/dl/')[1]!;
    const full = await dl.GET(new Request(`${ORIGIN}/dl/${token}`), ctx({ token }));
    expect(full.status).toBe(200);
    expect(Buffer.from(await full.arrayBuffer()).equals(CONTENT)).toBe(true);
    const part = await dl.GET(new Request(`${ORIGIN}/dl/${token}`, { headers: { range: 'bytes=100000-100999' } }), ctx({ token }));
    expect(part.status).toBe(206);
    expect(Buffer.from(await part.arrayBuffer()).equals(CONTENT.subarray(100000, 101000))).toBe(true);
  });

  it('pauses and resumes using whichever API generation the engine speaks', async () => {
    const hash = infoHash(NAME);
    expect((await pause.POST(req(`/api/torrents/${hash}/pause`, { method: 'POST' }), ctx({ hash }))).status).toBe(200);
    const client = new QbitClient({ baseUrl: engineUrl, username: user, password: pass });
    await until(async () => /paused|stopped/i.test((await client.get(hash))?.state ?? ''), 10_000, 'paused state');
    expect((await resume.POST(req(`/api/torrents/${hash}/resume`, { method: 'POST' }), ctx({ hash }))).status).toBe(200);
    await until(async () => !/paused|stopped/i.test((await client.get(hash))?.state ?? 'x') , 10_000, 'resumed state');
  });

  it('adds a magnet link (waiting for metadata), then cancelling deletes it', async () => {
    const h = 'ab'.repeat(20);
    const r = await torrents.POST(req('/api/torrents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ magnet: `magnet:?xt=urn:btih:${h}&dn=Live+Magnet` }) }));
    expect(r.status).toBe(201);
    const client = new QbitClient({ baseUrl: engineUrl, username: user, password: pass });
    const t = await until(() => client.get(h), 10_000, 'the magnet to appear');
    expect(['metaDL', 'forcedMetaDL', 'stalledDL', 'downloading', 'checkingResumeData', 'stoppedDL', 'pausedDL', 'queuedDL']).toContain(t?.state);
    expect((await one.DELETE(req(`/api/torrents/${h}`, { method: 'DELETE' }), ctx({ hash: h }))).status).toBe(200);
    expect(await client.get(h)).toBeNull();
  });

  it('removing a finished download deletes its files from disk', async () => {
    const hash = infoHash(NAME);
    expect((await one.DELETE(req(`/api/torrents/${hash}`, { method: 'DELETE' }), ctx({ hash }))).status).toBe(200);
    await until(async () => !fs.existsSync(path.join(downloads, 'torrentbox', NAME)), 10_000, 'files to be deleted');
  });
});
