import { describe, expect, it } from 'vitest';
import { mapState, toDownload, type QbTorrent } from '@/lib/qbittorrent';

const base: QbTorrent = {
  hash: 'a'.repeat(40), name: 'Thing', state: 'downloading', progress: 0.5, size: 1000, completed: 500, dlspeed: 100, eta: 5, num_seeds: 3, num_leechs: 1,
  added_on: 1_700_000_000, completion_on: -1, category: 'torrentbox', save_path: '/downloads/torrentbox',
};

describe('mapState: every qBittorrent state lands on exactly one app state', () => {
  const cases: Array<[string, number, string]> = [
    ['metaDL', 0, 'metadata'], ['forcedMetaDL', 0, 'metadata'],
    ['queuedDL', 0, 'queued'],
    ['downloading', 0.4, 'downloading'], ['forcedDL', 0.4, 'downloading'], ['allocating', 0, 'downloading'],
    ['checkingDL', 0.2, 'downloading'], ['checkingResumeData', 0.2, 'downloading'], ['moving', 0.9, 'downloading'],
    ['stalledDL', 0.3, 'stalled'],
    ['pausedDL', 0.3, 'paused'], ['stoppedDL', 0.3, 'paused'],
    ['error', 0.3, 'error'], ['missingFiles', 0.3, 'error'],
    ['uploading', 1, 'complete'], ['forcedUP', 1, 'complete'], ['stalledUP', 1, 'complete'], ['queuedUP', 1, 'complete'],
    ['checkingUP', 1, 'complete'], ['pausedUP', 1, 'complete'], ['stoppedUP', 1, 'complete'],
    ['someFutureState', 0.5, 'downloading'],
  ];
  it.each(cases)('%s at %d -> %s', (state, progress, expected) => {
    expect(mapState({ state, progress }).state).toBe(expected);
  });
  it('treats progress === 1 as complete even when seeding has stopped', () => {
    expect(mapState({ state: 'stoppedUP', progress: 1 }).state).toBe('complete');
  });
  it('explains stalled and error states in plain words', () => {
    expect(mapState({ state: 'stalledDL', progress: 0.1 }).message).toMatch(/No peers/);
    expect(mapState({ state: 'missingFiles', progress: 0.1 }).message).toMatch(/went missing/);
  });
});

describe('toDownload', () => {
  it('maps fields and never leaks raw qBittorrent ones', () => {
    const d = toDownload(base, { retentionMs: 72 * 3600e3 });
    expect(d).toMatchObject({ hash: base.hash, name: 'Thing', state: 'downloading', progress: 0.5, sizeBytes: 1000, doneBytes: 500, speedBps: 100, etaSeconds: 5, peers: 4, completedAt: null, deletesAt: null });
    expect(Object.keys(d)).not.toContain('save_path');
    expect(Object.keys(d)).not.toContain('category');
  });
  it('hides infinite ETAs and a name that is just the hash', () => {
    const d = toDownload({ ...base, eta: 8640000, name: base.hash, state: 'metaDL', progress: 0, size: 0 }, { retentionMs: 1 });
    expect(d.etaSeconds).toBeNull();
    expect(d.name).toBe('');
    expect(d.state).toBe('metadata');
  });
  it('computes completedAt and deletesAt from completion_on and the retention window', () => {
    const d = toDownload({ ...base, state: 'uploading', progress: 1, completion_on: 1_700_001_000 }, { retentionMs: 3600e3 });
    expect(d.state).toBe('complete');
    expect(d.completedAt).toBe(new Date(1_700_001_000_000).toISOString());
    expect(d.deletesAt).toBe(new Date(1_700_001_000_000 + 3600e3).toISOString());
    expect(d.speedBps).toBe(0);
  });
  it('shows no speed or ETA when paused', () => {
    const d = toDownload({ ...base, state: 'pausedDL' }, { retentionMs: 1 });
    expect(d).toMatchObject({ state: 'paused', speedBps: 0, etaSeconds: null });
  });
});
