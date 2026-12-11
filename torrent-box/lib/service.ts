import { CATEGORY, type Config } from './config';
import { ApiError } from './errors';
import { enforceLimits } from './enforce';
import { readNotices } from './notices';
import { mapState, toDownload, toFiles, type QbTorrent, type QbitClient } from './qbittorrent';
import { diskStats } from './storage';
import { isHash } from './magnet';
import type { Download, Notice, StatusInfo } from './types';

/** Validate a hash from a URL and make sure the torrent belongs to the app's category. */
export async function requireTorrent(client: QbitClient, hash: string): Promise<QbTorrent> {
  if (!isHash(hash)) throw new ApiError(400, 'BAD_HASH', 'That is not a valid download id.');
  const t = await client.get(hash.toLowerCase());
  if (!t || t.category !== CATEGORY) throw new ApiError(404, 'NOT_FOUND', 'That download no longer exists.');
  return t;
}

export async function listDownloads(client: QbitClient, cfg: Config): Promise<{ downloads: Download[]; notices: Notice[] }> {
  let torrents = await client.list();
  const removed = await enforceLimits(client, cfg, torrents);
  if (removed.length) torrents = torrents.filter((t) => !removed.includes(t.hash));
  const downloads = torrents.map((t) => toDownload(t, { retentionMs: cfg.retentionMs })).sort((a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt));
  return { downloads, notices: await readNotices(cfg.dataDir) };
}

export async function getStatus(client: QbitClient, cfg: Config): Promise<StatusInfo> {
  const counts: StatusInfo['counts'] = { metadata: 0, queued: 0, downloading: 0, paused: 0, stalled: 0, error: 0, complete: 0 };
  let reachable = true;
  let engineVersion: string | null = null;
  let committed = 0;
  try {
    engineVersion = await client.appVersion();
    for (const t of await client.list()) {
      counts[mapState(t).state]++;
      committed += t.size > 0 ? t.size : (t.total_size ?? 0);
    }
  } catch {
    reachable = false;
  }
  let disk = { freeBytes: 0, totalBytes: 0, usedPercent: 0 };
  try { disk = await diskStats(cfg.downloadsDir); } catch { /* downloads folder missing: shown as 0 */ }
  return {
    version: process.env.npm_package_version ?? '1.0.0',
    engine: { reachable, version: engineVersion },
    disk: { ...disk, minFreeBytes: cfg.minFreeBytes },
    quota: { usedBytes: committed, quotaBytes: cfg.quotaBytes, usedPercent: Math.min(100, Math.round((committed / cfg.quotaBytes) * 100)) },
    counts,
    active: counts.downloading + counts.metadata + counts.stalled + counts.queued,
  };
}

export async function getDetail(client: QbitClient, cfg: Config, hash: string): Promise<Download> {
  const t = await requireTorrent(client, hash);
  const d = toDownload(t, { retentionMs: cfg.retentionMs });
  d.files = toFiles(await client.files(t.hash));
  return d;
}
