// The background worker: every CLEANUP_INTERVAL_MINUTES it
//   1. removes unfinished downloads that turned out to be too big (magnets), remembering why,
//   2. deletes finished downloads once RETENTION_HOURS have passed,
//   3. if usage is still over the storage quota, deletes the oldest finished ones first,
//   4. removes orphaned files in DOWNLOADS_DIR/torrentbox that no torrent owns (after a one-hour grace period).
// Active downloads are never touched. Every deletion is logged as one JSON line.
import fs from 'node:fs/promises';
import path from 'node:path';
import { getConfig, type Config } from '../lib/config';
import { enforceLimits, log } from '../lib/enforce';
import { QbitClient, mapState, type QbTorrent } from '../lib/qbittorrent';
import { decideRetention, findOrphans, type Managed } from '../lib/retention';

export const ORPHAN_GRACE_MS = 3600e3;

export type CleanupResult = { limited: string[]; deleted: { hash: string; reason: string }[]; orphans: string[] };

/** Top-level entries of the managed folder that these torrents account for. */
export function ownedNames(torrents: QbTorrent[], managedDir: string): Set<string> {
  const owned = new Set<string>();
  for (const t of torrents) {
    for (const p of [t.content_path, path.join(t.save_path, t.name)]) {
      if (!p) continue;
      const rel = path.relative(managedDir, p);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
      const top = rel.split(path.sep)[0];
      if (top) owned.add(top);
    }
  }
  return owned;
}

export async function runCleanup(cfg: Config, client: QbitClient, nowMs = Date.now()): Promise<CleanupResult> {
  const result: CleanupResult = { limited: [], deleted: [], orphans: [] };
  // If the engine can't be reached this throws and the whole cycle is skipped: never delete anything on a guess.
  let torrents = await client.list();

  result.limited = await enforceLimits(client, cfg, torrents);
  torrents = torrents.filter((t) => !result.limited.includes(t.hash));

  const managed: Managed[] = torrents.map((t) => {
    const complete = mapState(t).state === 'complete';
    return {
      hash: t.hash,
      sizeBytes: t.size > 0 ? t.size : (t.total_size ?? 0),
      complete,
      completedAtMs: complete ? (t.completion_on > 0 ? t.completion_on * 1000 : t.added_on * 1000) : null,
      addedAtMs: t.added_on * 1000,
    };
  });
  for (const d of decideRetention({ torrents: managed, nowMs, retentionMs: cfg.retentionMs, quotaBytes: cfg.quotaBytes })) {
    try {
      await client.remove(d.hash);
      result.deleted.push({ hash: d.hash, reason: d.reason });
      log('delete', { hash: d.hash, reason: d.reason, detail: d.detail });
    } catch (e) {
      log('delete-failed', { hash: d.hash, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const remaining = torrents.filter((t) => !result.deleted.some((d) => d.hash === t.hash));

  // Orphans: only inside the managed folder, only top-level entries, never anything a torrent owns.
  let entries: { name: string; mtimeMs: number }[] = [];
  try {
    const names = await fs.readdir(cfg.managedDir);
    entries = (await Promise.all(names.map(async (name) => ({ name, mtimeMs: (await fs.stat(path.join(cfg.managedDir, name))).mtimeMs })))).filter(Boolean);
  } catch {
    return result; // folder missing: nothing to clean
  }
  for (const name of findOrphans({ entries, ownedNames: ownedNames(remaining, cfg.managedDir), nowMs, graceMs: ORPHAN_GRACE_MS })) {
    const target = path.join(cfg.managedDir, name);
    if (path.dirname(target) !== cfg.managedDir) continue; // paranoia: a name with separators never reaches rm
    try {
      await fs.rm(target, { recursive: true, force: true });
      result.orphans.push(name);
      log('delete', { path: name, reason: 'orphan' });
    } catch (e) {
      log('delete-failed', { path: name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return result;
}

async function main(): Promise<void> {
  const cfg = getConfig();
  const client = QbitClient.fromConfig(cfg);
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  const stop = (signal: string) => { log('worker-stop', { signal }); stopping = true; if (timer) clearTimeout(timer); };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
  log('worker-start', { intervalMinutes: cfg.cleanupIntervalMs / 60e3, retentionHours: cfg.retentionMs / 3600e3 });

  const cycle = async () => {
    try {
      const r = await runCleanup(cfg, client);
      log('cleanup', { limited: r.limited.length, deleted: r.deleted.length, orphans: r.orphans.length });
    } catch (e) {
      log('cleanup-skipped', { error: e instanceof Error ? e.message : String(e) });
    }
    if (!stopping) timer = setTimeout(cycle, cfg.cleanupIntervalMs);
  };
  timer = setTimeout(cycle, 5000);
}

// Run when executed directly (node worker/cleanup.js), not when imported by tests.
const entry = process.argv[1] ?? '';
if (/[\\/]cleanup\.(?:js|mjs|ts)$/.test(entry) && !process.env.VITEST) void main();
