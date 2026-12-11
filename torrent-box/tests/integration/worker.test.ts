import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { HASH, setup, type Harness } from '../helpers/env';
import { loadConfig } from '@/lib/config';
import { QbitClient } from '@/lib/qbittorrent';
import { ORPHAN_GRACE_MS, ownedNames, runCleanup } from '@/worker/cleanup';

const H = 3600e3;
let h: Harness;
beforeAll(async () => { h = await setup({ metadataMs: 0 }); });
afterAll(async () => { await h.close(); });
afterEach(async () => { await fetch(`${h.mock.url}/__mock/reset`, { method: 'POST' }); });

const run = (nowMs = Date.now()) => runCleanup(loadConfig(h.env), new QbitClient({ baseUrl: h.mock.url, username: 'admin', password: h.mock.opts.password }), nowMs);
const managed = () => path.join(h.downloads, 'torrentbox');
const hashN = (n: number) => String(n).padStart(2, '0').repeat(20);

describe('worker: retention', () => {
  it('deletes finished downloads (and their files) after RETENTION_HOURS, and keeps newer ones', async () => {
    h.mock.addComplete({ hash: hashN(10), name: 'old', files: [{ name: 'old/a.bin', size: 1000 }], completedAgoMs: 73 * H });
    h.mock.addComplete({ hash: hashN(11), name: 'fresh', files: [{ name: 'fresh/a.bin', size: 1000 }], completedAgoMs: 71 * H });
    const r = await run();
    expect(r.deleted).toEqual([{ hash: hashN(10), reason: 'expired' }]);
    expect([...h.mock.torrents.keys()]).toEqual([hashN(11)]);
    expect(fs.existsSync(path.join(managed(), 'old'))).toBe(false);
    expect(fs.existsSync(path.join(managed(), 'fresh', 'a.bin'))).toBe(true);
  });

  it('never deletes a download that is still running, however old', async () => {
    await fetch(`${h.mock.url}/__mock/config`, { method: 'POST', body: JSON.stringify({ bytesPerSecond: 1 }) });
    const client = new QbitClient({ baseUrl: h.mock.url, username: 'admin', password: h.mock.opts.password });
    await client.addMagnet(`magnet:?xt=urn:btih:${HASH}&dn=Slow`, managed());
    const r = await run(Date.now() + 1000 * H);
    expect(r.deleted).toEqual([]);
    expect(h.mock.torrents.has(HASH)).toBe(true);
    await fetch(`${h.mock.url}/__mock/config`, { method: 'POST', body: JSON.stringify({ bytesPerSecond: 8 * 1024 * 1024 }) });
  });

  it('when over quota, removes the oldest finished downloads first', async () => {
    const quota = 5 * 1024 ** 3;
    // three torrents of 2 GB each (sizes only: the mock writes real files of that size, so use sparse sizing via many small ones instead)
    const mk = (n: number, agoH: number) => {
      const t = h.mock.addComplete({ hash: hashN(n), name: `set${n}`, files: [{ name: `set${n}/f.bin`, size: 10 }], completedAgoMs: agoH * H });
      t.size = 2 * 1024 ** 3; // pretend it is big
    };
    mk(20, 30); mk(21, 10); mk(22, 20);
    void quota;
    const r = await run();
    expect(r.deleted).toEqual([{ hash: hashN(20), reason: 'over-quota' }]);
    expect([...h.mock.torrents.keys()].sort()).toEqual([hashN(21), hashN(22)]);
  });
});

describe('worker: orphans', () => {
  it('removes unowned files older than an hour, keeps owned and recent ones', async () => {
    h.mock.addComplete({ hash: hashN(30), name: 'owned', files: [{ name: 'owned/a.bin', size: 100 }] });
    fs.mkdirSync(path.join(managed(), 'stray-old'), { recursive: true });
    fs.writeFileSync(path.join(managed(), 'stray-old', 'x.bin'), 'x');
    fs.writeFileSync(path.join(managed(), 'stray-file.bin'), 'x');
    fs.mkdirSync(path.join(managed(), 'stray-new'), { recursive: true });
    const old = new Date(Date.now() - 2 * H);
    fs.utimesSync(path.join(managed(), 'stray-old'), old, old);
    fs.utimesSync(path.join(managed(), 'stray-file.bin'), old, old);
    const r = await run();
    expect(r.orphans.sort()).toEqual(['stray-file.bin', 'stray-old']);
    expect(fs.existsSync(path.join(managed(), 'owned', 'a.bin'))).toBe(true);
    expect(fs.existsSync(path.join(managed(), 'stray-new'))).toBe(true);
    expect(ORPHAN_GRACE_MS).toBe(H);
  });

  it('touches nothing outside the managed folder', async () => {
    fs.writeFileSync(path.join(h.downloads, 'other.txt'), 'keep me');
    fs.mkdirSync(path.join(h.downloads, 'incomplete'), { recursive: true });
    fs.writeFileSync(path.join(h.downloads, 'incomplete', 'partial.!qB'), 'keep me');
    const old = new Date(Date.now() - 5 * H);
    fs.utimesSync(path.join(h.downloads, 'other.txt'), old, old);
    await run();
    expect(fs.existsSync(path.join(h.downloads, 'other.txt'))).toBe(true);
    expect(fs.existsSync(path.join(h.downloads, 'incomplete', 'partial.!qB'))).toBe(true);
  });

  it('does nothing at all when the engine cannot be reached (never deletes on a guess)', async () => {
    fs.writeFileSync(path.join(managed(), 'precious.bin'), 'x');
    const old = new Date(Date.now() - 5 * H);
    fs.utimesSync(path.join(managed(), 'precious.bin'), old, old);
    const dead = new QbitClient({ baseUrl: 'http://127.0.0.1:1', username: 'a', password: 'b', timeoutMs: 300 });
    await expect(runCleanup(loadConfig(h.env), dead)).rejects.toMatchObject({ code: 'ENGINE_OFFLINE' });
    expect(fs.existsSync(path.join(managed(), 'precious.bin'))).toBe(true);
  });
});

describe('ownedNames', () => {
  const mk = (content_path: string, name: string, save_path = '/d/torrentbox') => ({ hash: 'h', name, content_path, save_path }) as never;
  it('maps content paths to the top-level entry they live under', () => {
    const names = ownedNames([mk('/d/torrentbox/Set One/a.bin', 'Set One'), mk('/d/torrentbox/file.iso', 'file.iso')], '/d/torrentbox');
    expect([...names].sort()).toEqual(['Set One', 'file.iso']);
  });
  it('ignores paths outside the managed folder, including ones that try to climb out', () => {
    const names = ownedNames([mk('/elsewhere/x', 'x', '/elsewhere'), mk('/d/torrentbox/../etc/passwd', '../etc', '/d/torrentbox')], '/d/torrentbox');
    expect([...names]).toEqual([]);
  });
});
