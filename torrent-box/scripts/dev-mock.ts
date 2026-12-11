// Runs the whole app against a fake qBittorrent, no Docker needed:  npm run dev:mock
//   MODE=start npm run dev:mock   (serves the production build; used by the end-to-end tests)
// Sign in with the password "letmein". Set MOCK_FAST=1 for quick downloads.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { MockQbit } from '../tests/helpers/mock-qbit';

const port = Number(process.env.PORT ?? 3100);
const mockPort = Number(process.env.MOCK_PORT ?? 3101);
const mode = process.env.MODE === 'start' ? 'start' : 'dev';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'torrent-box-mock-'));
const downloads = path.join(root, 'downloads');
const data = path.join(root, 'data');
fs.mkdirSync(path.join(downloads, 'torrentbox'), { recursive: true });
fs.mkdirSync(data, { recursive: true });

const fast = process.env.MOCK_FAST === '1';
const mock = await new MockQbit({
  downloadsDir: downloads, port: mockPort, metadataMs: fast ? 800 : 4000, bytesPerSecond: fast ? 20 * 1024 * 1024 : 2 * 1024 * 1024,
  magnetSize: fast ? 20 * 1024 * 1024 : 300 * 1024 * 1024,
}).start();

const env = {
  ...process.env,
  PUBLIC_URL: `http://localhost:${port}`,
  APP_PASSWORD_HASH: await hash('letmein'),
  SESSION_SECRET: randomBytes(32).toString('base64'),
  LINK_SECRET: randomBytes(32).toString('base64'),
  QBIT_URL: mock.url,
  QBIT_USERNAME: 'admin',
  QBIT_PASSWORD: mock.opts.password,
  DOWNLOADS_DIR: downloads,
  DATA_DIR: data,
  STORAGE_QUOTA_GB: '5',
  MIN_FREE_DISK_GB: '0',
  MAX_TORRENT_SIZE_GB: '2',
  LINK_TTL_MINUTES: process.env.LINK_TTL_MINUTES ?? '60',
  RETENTION_HOURS: '72',
};
console.log(`mock qBittorrent on ${mock.url}; app on http://localhost:${port} (password: letmein); files in ${root}`);

const next = spawn(path.resolve('node_modules/.bin/next'), [mode, '-p', String(port)], { env, stdio: 'inherit' });
const stop = () => { next.kill('SIGTERM'); void mock.stop().finally(() => process.exit(0)); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
next.on('exit', (code) => { void mock.stop().finally(() => process.exit(code ?? 0)); });
