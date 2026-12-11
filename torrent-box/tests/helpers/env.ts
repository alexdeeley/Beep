// Shared setup for integration tests: a temp downloads folder, a mock qBittorrent, and the app's environment pointing at both.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { MockQbit, type MockOptions } from './mock-qbit';
import { resetConfigForTests } from '@/lib/config';
import { resetQbitForTests } from '@/lib/http';
import { loginLimiter } from '@/lib/auth';
import { createSessionToken } from '@/lib/session';
import { loadConfig } from '@/lib/config';

export const PASSWORD = 'correct horse battery';
export const ORIGIN = 'https://box.test';

export type Harness = {
  mock: MockQbit; root: string; downloads: string; data: string; env: Record<string, string>; cookie: string;
  req: (path: string, init?: RequestInit & { auth?: boolean; origin?: string | null }) => Request;
  close: () => Promise<void>;
};

export async function setup(opts: Partial<MockOptions> = {}, extraEnv: Record<string, string> = {}): Promise<Harness> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tb-int-')));
  const downloads = path.join(root, 'downloads');
  const data = path.join(root, 'data');
  fs.mkdirSync(path.join(downloads, 'torrentbox'), { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  const mock = await new MockQbit({ downloadsDir: downloads, ...opts }).start();
  const env: Record<string, string> = {
    PUBLIC_URL: ORIGIN, APP_PASSWORD_HASH: await hash(PASSWORD), SESSION_SECRET: randomBytes(32).toString('base64'), LINK_SECRET: randomBytes(32).toString('base64'),
    QBIT_URL: mock.url, QBIT_USERNAME: 'admin', QBIT_PASSWORD: mock.opts.password, DOWNLOADS_DIR: downloads, DATA_DIR: data,
    STORAGE_QUOTA_GB: '5', MIN_FREE_DISK_GB: '0', MAX_TORRENT_SIZE_GB: '2', ...extraEnv,
  };
  for (const [k, v] of Object.entries(env)) process.env[k] = v;
  resetConfigForTests();
  resetQbitForTests();
  loginLimiter.reset();
  const cookie = `tb_session=${await createSessionToken(loadConfig(env))}`;
  const req: Harness['req'] = (p, init = {}) => {
    const { auth = true, origin = ORIGIN, ...rest } = init;
    const headers = new Headers(rest.headers);
    if (auth && !headers.has('cookie')) headers.set('cookie', cookie);
    const method = (rest.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && origin !== null) headers.set('origin', origin);
    return new Request(`${ORIGIN}${p}`, { ...rest, headers });
  };
  return {
    mock, root, downloads, data, env, cookie, req,
    close: async () => { await mock.stop().catch(() => {}); fs.rmSync(root, { recursive: true, force: true }); },
  };
}

export const ctx = <P extends Record<string, string>>(p: P) => ({ params: Promise.resolve(p) });
export const HASH = 'a1'.repeat(20);
export const MAGNET = (h = HASH, name = 'Test+ISO') => `magnet:?xt=urn:btih:${h}&dn=${name}`;
