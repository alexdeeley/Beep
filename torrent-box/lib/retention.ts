import { checkCanAdd } from './storage';

// Pure decision functions for deleting things. No I/O, no clocks: everything is passed in so tests can use fake time.

export type Managed = {
  hash: string;
  sizeBytes: number;
  complete: boolean;
  completedAtMs: number | null;
  addedAtMs: number;
};

export type Deletion = { hash: string; reason: 'expired' | 'over-quota'; detail: string };

/**
 * Completed torrents are deleted once `completedAt + retention` has passed. If usage is still over quota after that,
 * the oldest completed torrents go first until it is under. Downloads that are still running are never touched.
 */
export function decideRetention(opts: { torrents: Managed[]; nowMs: number; retentionMs: number; quotaBytes: number }): Deletion[] {
  const out: Deletion[] = [];
  const gone = new Set<string>();
  for (const t of opts.torrents) {
    if (t.complete && t.completedAtMs !== null && opts.nowMs >= t.completedAtMs + opts.retentionMs) {
      out.push({ hash: t.hash, reason: 'expired', detail: `finished ${Math.round((opts.nowMs - t.completedAtMs) / 3600e3)} h ago` });
      gone.add(t.hash);
    }
  }
  let usage = opts.torrents.filter((t) => !gone.has(t.hash)).reduce((n, t) => n + t.sizeBytes, 0);
  if (usage > opts.quotaBytes) {
    const oldest = opts.torrents
      .filter((t) => t.complete && !gone.has(t.hash))
      .sort((a, b) => (a.completedAtMs ?? a.addedAtMs) - (b.completedAtMs ?? b.addedAtMs));
    for (const t of oldest) {
      if (usage <= opts.quotaBytes) break;
      out.push({ hash: t.hash, reason: 'over-quota', detail: 'oldest finished download, storage limit exceeded' });
      usage -= t.sizeBytes;
      gone.add(t.hash);
    }
  }
  return out;
}

export type LimitCandidate = { hash: string; sizeBytes: number; metadataKnown: boolean; complete: boolean; addedAtMs: number };

/**
 * Magnet links are only checked once their metadata arrives. Anything unfinished that is too big, or that would push the
 * total over the quota, is removed with a reason. Finished downloads are never rejected here (they count toward usage).
 */
export function decideLimits(opts: { torrents: LimitCandidate[]; maxTorrentBytes: number; quotaBytes: number }): { hash: string; reason: string }[] {
  const out: { hash: string; reason: string }[] = [];
  let running = 0;
  for (const t of [...opts.torrents].sort((a, b) => a.addedAtMs - b.addedAtMs)) {
    if (!t.metadataKnown) continue;
    if (t.complete) { running += t.sizeBytes; continue; }
    const verdict = checkCanAdd({
      sizeBytes: t.sizeBytes,
      freeBytes: Number.POSITIVE_INFINITY,
      minFreeBytes: 0,
      committedBytes: running,
      quotaBytes: opts.quotaBytes,
      maxTorrentBytes: opts.maxTorrentBytes,
    });
    if (!verdict.ok) out.push({ hash: t.hash, reason: verdict.message });
    else running += t.sizeBytes;
  }
  return out;
}

/** Entries in the managed folder that no torrent owns and that are older than the grace period. */
export function findOrphans(opts: { entries: { name: string; mtimeMs: number }[]; ownedNames: Set<string>; nowMs: number; graceMs: number }): string[] {
  return opts.entries
    .filter((e) => !opts.ownedNames.has(e.name) && opts.nowMs - e.mtimeMs >= opts.graceMs)
    .map((e) => e.name);
}
