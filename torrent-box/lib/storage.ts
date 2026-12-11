import fs from 'node:fs/promises';
import path from 'node:path';

export class PathError extends Error {}

/**
 * Resolve `relative` under `root` and make sure the real path (after following symlinks) is still inside `root`.
 * Rejects `..`, absolute paths and symlinks that point outside. Returns the real path of an existing regular file.
 */
export async function resolveSafeFile(root: string, base: string, relative: string): Promise<string> {
  if (relative.includes('\0') || path.isAbsolute(relative)) throw new PathError('unsafe path');
  const realRoot = await fs.realpath(root);
  const candidate = path.resolve(base, relative);
  const lexicallyInside = (p: string, r: string) => p === r || p.startsWith(r + path.sep);
  if (!lexicallyInside(candidate, path.resolve(base))) throw new PathError('path escapes its folder');
  let real: string;
  try {
    real = await fs.realpath(candidate);
  } catch {
    throw new PathError('file not found');
  }
  if (!lexicallyInside(real, realRoot)) throw new PathError('path leaves the downloads folder');
  const st = await fs.stat(real);
  if (!st.isFile()) throw new PathError('not a regular file');
  return real;
}

export type DiskStats = { freeBytes: number; totalBytes: number; usedPercent: number };

export async function diskStats(dir: string): Promise<DiskStats> {
  const s = await fs.statfs(dir);
  const total = s.blocks * s.bsize;
  const free = s.bavail * s.bsize;
  return { freeBytes: free, totalBytes: total, usedPercent: total > 0 ? Math.round(((total - free) / total) * 100) : 0 };
}

/** Pure quota arithmetic so it can be tested without a disk. */
export function checkCanAdd(opts: {
  sizeBytes: number | null; // null = unknown (magnet before metadata)
  freeBytes: number;
  minFreeBytes: number;
  committedBytes: number; // total size of everything already managed
  quotaBytes: number;
  maxTorrentBytes: number;
}): { ok: true } | { ok: false; code: string; message: string } {
  const gb = (n: number) => `${(n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
  if (opts.freeBytes < opts.minFreeBytes) {
    return { ok: false, code: 'DISK_FULL', message: `The server is nearly out of disk space (${gb(opts.freeBytes)} free). Remove something first.` };
  }
  if (opts.sizeBytes === null) return { ok: true };
  if (opts.sizeBytes > opts.maxTorrentBytes) {
    return { ok: false, code: 'TOO_BIG', message: `Too big: ${gb(opts.sizeBytes)}, limit is ${gb(opts.maxTorrentBytes)}.` };
  }
  if (opts.committedBytes + opts.sizeBytes > opts.quotaBytes) {
    return { ok: false, code: 'QUOTA', message: `Not enough room: this needs ${gb(opts.sizeBytes)} and the storage limit is ${gb(opts.quotaBytes)} (${gb(opts.committedBytes)} in use). Remove something first.` };
  }
  if (opts.freeBytes - opts.sizeBytes < opts.minFreeBytes) {
    return { ok: false, code: 'DISK_FULL', message: `Not enough free disk space for ${gb(opts.sizeBytes)} (${gb(opts.freeBytes)} free).` };
  }
  return { ok: true };
}
