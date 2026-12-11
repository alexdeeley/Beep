import type { Config } from './config';
import { decideLimits } from './retention';
import { addNotice } from './notices';
import type { QbTorrent, QbitClient } from './qbittorrent';
import { mapState } from './qbittorrent';

export const log = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...data }));

/** Removes unfinished downloads that turn out to be too big (magnets) and remembers why. Used by the list route and the worker. */
export async function enforceLimits(client: QbitClient, cfg: Config, torrents: QbTorrent[]): Promise<string[]> {
  const candidates = torrents.map((t) => {
    const m = mapState(t);
    return {
      hash: t.hash,
      sizeBytes: t.size > 0 ? t.size : (t.total_size ?? 0),
      metadataKnown: m.state !== 'metadata' && (t.size > 0 || (t.total_size ?? 0) > 0),
      complete: m.state === 'complete',
      addedAtMs: t.added_on * 1000,
    };
  });
  const verdicts = decideLimits({ torrents: candidates, maxTorrentBytes: cfg.maxTorrentBytes, quotaBytes: cfg.quotaBytes });
  const removed: string[] = [];
  for (const v of verdicts) {
    const t = torrents.find((x) => x.hash === v.hash);
    try {
      await client.remove(v.hash);
      await addNotice(cfg.dataDir, { hash: v.hash, name: t && t.name !== t.hash ? t.name : 'A magnet link', reason: v.reason });
      log('delete', { hash: v.hash, reason: 'limit', detail: v.reason });
      removed.push(v.hash);
    } catch (e) {
      log('delete-failed', { hash: v.hash, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return removed;
}
