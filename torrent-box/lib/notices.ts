import fs from 'node:fs/promises';
import path from 'node:path';
import type { Notice } from './types';

// The one thing the app remembers that qBittorrent doesn't: why it removed a download on its own.
// A tiny JSON file in DATA_DIR; at most 20 entries, nothing older than a week.

const FILE = 'notices.json';
const WEEK = 7 * 24 * 3600e3;

export async function readNotices(dataDir: string, now = Date.now()): Promise<Notice[]> {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(dataDir, FILE), 'utf8')) as Notice[];
    return raw.filter((n) => now - Date.parse(n.at) < WEEK);
  } catch {
    return [];
  }
}

async function write(dataDir: string, list: Notice[]): Promise<void> {
  await fs.mkdir(dataDir, { recursive: true });
  const tmp = path.join(dataDir, `${FILE}.${process.pid}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(list.slice(-20)), 'utf8');
  await fs.rename(tmp, path.join(dataDir, FILE));
}

export async function addNotice(dataDir: string, n: Omit<Notice, 'at'> & { at?: string }, now = Date.now()): Promise<void> {
  const list = (await readNotices(dataDir, now)).filter((x) => x.hash !== n.hash);
  list.push({ ...n, at: n.at ?? new Date(now).toISOString() });
  await write(dataDir, list);
}

export async function removeNotice(dataDir: string, hash: string): Promise<boolean> {
  const list = await readNotices(dataDir);
  const next = list.filter((x) => x.hash.toLowerCase() !== hash.toLowerCase());
  if (next.length === list.length) return false;
  await write(dataDir, next);
  return true;
}
