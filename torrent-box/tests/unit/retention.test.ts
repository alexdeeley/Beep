import { describe, expect, it } from 'vitest';
import { decideLimits, decideRetention, findOrphans, type Managed } from '@/lib/retention';

const H = 3600e3;
const GB = 1024 ** 3;
const NOW = Date.UTC(2026, 0, 10, 12, 0, 0);
const t = (hash: string, o: Partial<Managed> = {}): Managed => ({ hash, sizeBytes: GB, complete: true, completedAtMs: NOW - H, addedAtMs: NOW - 2 * H, ...o });

describe('decideRetention (fake clock)', () => {
  it('keeps completed downloads until retention has passed, then deletes them', () => {
    const torrents = [t('young', { completedAtMs: NOW - 71 * H }), t('exact', { completedAtMs: NOW - 72 * H }), t('old', { completedAtMs: NOW - 100 * H })];
    const out = decideRetention({ torrents, nowMs: NOW, retentionMs: 72 * H, quotaBytes: 100 * GB });
    expect(out.map((d) => d.hash).sort()).toEqual(['exact', 'old']);
    expect(out.every((d) => d.reason === 'expired')).toBe(true);
  });
  it('never touches active downloads, however old', () => {
    const torrents = [t('running', { complete: false, completedAtMs: null, addedAtMs: NOW - 500 * H })];
    expect(decideRetention({ torrents, nowMs: NOW, retentionMs: H, quotaBytes: 0 })).toEqual([]);
  });
  it('when over quota, removes the oldest finished downloads first until under', () => {
    const torrents = [
      t('newest', { completedAtMs: NOW - 1 * H }),
      t('oldest', { completedAtMs: NOW - 10 * H }),
      t('middle', { completedAtMs: NOW - 5 * H }),
    ];
    const out = decideRetention({ torrents, nowMs: NOW, retentionMs: 72 * H, quotaBytes: 2 * GB });
    expect(out).toEqual([{ hash: 'oldest', reason: 'over-quota', detail: expect.any(String) }]);
  });
  it('counts active downloads toward usage but will not delete them to get under quota', () => {
    const torrents = [t('done', { completedAtMs: NOW - H }), t('active', { complete: false, completedAtMs: null, sizeBytes: 10 * GB })];
    const out = decideRetention({ torrents, nowMs: NOW, retentionMs: 72 * H, quotaBytes: 5 * GB });
    expect(out.map((d) => d.hash)).toEqual(['done']);
  });
  it('does not double count: expired items are gone before the quota is measured', () => {
    const torrents = [t('expired', { completedAtMs: NOW - 80 * H, sizeBytes: 5 * GB }), t('fresh', { sizeBytes: 5 * GB })];
    const out = decideRetention({ torrents, nowMs: NOW, retentionMs: 72 * H, quotaBytes: 6 * GB });
    expect(out).toEqual([{ hash: 'expired', reason: 'expired', detail: expect.any(String) }]);
  });
});

describe('decideLimits (magnets after metadata)', () => {
  const c = (hash: string, o = {}) => ({ hash, sizeBytes: GB, metadataKnown: true, complete: false, addedAtMs: 1, ...o });
  it('removes unfinished downloads over the per-torrent limit with the reason in plain words', () => {
    const out = decideLimits({ torrents: [c('big', { sizeBytes: 48 * GB })], maxTorrentBytes: 30 * GB, quotaBytes: 200 * GB });
    expect(out).toEqual([{ hash: 'big', reason: 'Too big: 48 GB, limit is 30 GB.' }]);
  });
  it('waits for metadata before judging', () => {
    expect(decideLimits({ torrents: [c('x', { metadataKnown: false, sizeBytes: 0 })], maxTorrentBytes: GB, quotaBytes: GB })).toEqual([]);
  });
  it('rejects the newest when the quota would be exceeded, and keeps finished ones', () => {
    const out = decideLimits({
      torrents: [c('done', { complete: true, sizeBytes: 8 * GB, addedAtMs: 1 }), c('older', { sizeBytes: 1 * GB, addedAtMs: 2 }), c('newer', { sizeBytes: 2 * GB, addedAtMs: 3 })],
      maxTorrentBytes: 50 * GB, quotaBytes: 10 * GB,
    });
    expect(out.map((o) => o.hash)).toEqual(['newer']);
  });
  it('never rejects a finished download, even if limits were lowered later', () => {
    expect(decideLimits({ torrents: [c('done', { complete: true, sizeBytes: 40 * GB })], maxTorrentBytes: GB, quotaBytes: GB })).toEqual([]);
  });
});

describe('findOrphans', () => {
  const entries = [{ name: 'owned', mtimeMs: NOW - 5 * H }, { name: 'stray-old', mtimeMs: NOW - 5 * H }, { name: 'stray-new', mtimeMs: NOW - 10 * 60e3 }];
  it('returns unowned entries older than the grace period only', () => {
    expect(findOrphans({ entries, ownedNames: new Set(['owned']), nowMs: NOW, graceMs: H })).toEqual(['stray-old']);
  });
  it('returns nothing when everything is owned', () => {
    expect(findOrphans({ entries, ownedNames: new Set(['owned', 'stray-old', 'stray-new']), nowMs: NOW, graceMs: H })).toEqual([]);
  });
});
