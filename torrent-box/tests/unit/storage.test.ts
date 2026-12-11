import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkCanAdd, PathError, resolveSafeFile } from '@/lib/storage';

const GB = 1024 ** 3;
let root: string, outside: string, base: string;

beforeAll(() => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tb-storage-')));
  root = path.join(tmp, 'downloads');
  outside = path.join(tmp, 'outside');
  base = path.join(root, 'torrentbox');
  fs.mkdirSync(path.join(base, 'set'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(base, 'set', 'a.txt'), 'hello');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'nope');
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(base, 'set', 'link-file'));
  fs.symlinkSync(outside, path.join(base, 'set', 'link-dir'));
});
afterAll(() => fs.rmSync(path.dirname(root), { recursive: true, force: true }));

describe('resolveSafeFile', () => {
  it('resolves a normal file', async () => {
    expect(await resolveSafeFile(root, base, 'set/a.txt')).toBe(path.join(base, 'set', 'a.txt'));
  });
  it.each(['../../outside/secret.txt', '../torrentbox/../../outside/secret.txt', 'set/../../../outside/secret.txt'])('rejects %s', async (rel) => {
    await expect(resolveSafeFile(root, base, rel)).rejects.toBeInstanceOf(PathError);
  });
  it('rejects absolute paths and null bytes', async () => {
    await expect(resolveSafeFile(root, base, path.join(outside, 'secret.txt'))).rejects.toBeInstanceOf(PathError);
    await expect(resolveSafeFile(root, base, 'set/a.txt\0.png')).rejects.toBeInstanceOf(PathError);
  });
  it('rejects a symlink to a file outside the downloads folder', async () => {
    await expect(resolveSafeFile(root, base, 'set/link-file')).rejects.toBeInstanceOf(PathError);
  });
  it('rejects a path through a symlinked directory that leaves the downloads folder', async () => {
    await expect(resolveSafeFile(root, base, 'set/link-dir/secret.txt')).rejects.toBeInstanceOf(PathError);
  });
  it('rejects directories and missing files', async () => {
    await expect(resolveSafeFile(root, base, 'set')).rejects.toBeInstanceOf(PathError);
    await expect(resolveSafeFile(root, base, 'set/missing.txt')).rejects.toBeInstanceOf(PathError);
  });
  it('rejects a save path that is itself outside the downloads folder', async () => {
    await expect(resolveSafeFile(root, outside, 'secret.txt')).rejects.toBeInstanceOf(PathError);
  });
});

describe('checkCanAdd', () => {
  const base = { freeBytes: 100 * GB, minFreeBytes: 10 * GB, committedBytes: 0, quotaBytes: 200 * GB, maxTorrentBytes: 50 * GB };
  it('accepts something that fits', () => expect(checkCanAdd({ ...base, sizeBytes: 5 * GB }).ok).toBe(true));
  it('accepts a magnet of unknown size while there is room on disk', () => expect(checkCanAdd({ ...base, sizeBytes: null }).ok).toBe(true));
  it('refuses everything when free disk is already below the minimum', () => {
    const r = checkCanAdd({ ...base, freeBytes: 5 * GB, sizeBytes: null });
    expect(r).toMatchObject({ ok: false, code: 'DISK_FULL' });
  });
  it('refuses a torrent over the per-torrent limit, with the sizes in the message', () => {
    const r = checkCanAdd({ ...base, sizeBytes: 48 * GB, maxTorrentBytes: 30 * GB });
    expect(r).toMatchObject({ ok: false, code: 'TOO_BIG' });
    if (!r.ok) expect(r.message).toBe('Too big: 48 GB, limit is 30 GB.');
  });
  it('refuses when it would exceed the storage quota', () => {
    expect(checkCanAdd({ ...base, sizeBytes: 20 * GB, committedBytes: 190 * GB })).toMatchObject({ ok: false, code: 'QUOTA' });
  });
  it('refuses when adding it would leave less than the minimum free disk', () => {
    expect(checkCanAdd({ ...base, sizeBytes: 45 * GB, freeBytes: 50 * GB })).toMatchObject({ ok: false, code: 'DISK_FULL' });
  });
});
