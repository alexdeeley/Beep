// Runs the whole app against a fake qBittorrent, no Docker needed:  npm run dev:mock
//   MODE=start npm run dev:mock   (serves the production build; used by the end-to-end tests)
// Sign in with the password "letmein". Tune the simulation with MOCK_META_MS, MOCK_SPEED_MBPS and MOCK_SIZE_MB.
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

const MB = 1024 * 1024;
const mock = await new MockQbit({
  downloadsDir: downloads, port: mockPort,
  metadataMs: Number(process.env.MOCK_META_MS ?? 4000),
  bytesPerSecond: Number(process.env.MOCK_SPEED_MBPS ?? 2) * MB,
  magnetSize: Number(process.env.MOCK_SIZE_MB ?? 300) * MB,
  magnetFiles: [{ name: 'Sample Linux ISO/linux.iso', size: Number(process.env.MOCK_SIZE_MB ?? 300) * MB }],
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

let next;
if (mode === 'start') {
  // Run exactly what the Docker image runs: the standalone server, with static files and public/ beside it.
  const sa = path.resolve('.next/standalone');
  if (!fs.existsSync(path.join(sa, 'server.js'))) throw new Error('Run "npm run build" first.');
  fs.cpSync(path.resolve('.next/static'), path.join(sa, '.next/static'), { recursive: true });
  fs.cpSync(path.resolve('public'), path.join(sa, 'public'), { recursive: true });
  next = spawn(process.execPath, ['server.js'], { cwd: sa, env: { ...env, PORT: String(port), HOSTNAME: '0.0.0.0' }, stdio: 'inherit' });
} else {
  next = spawn(path.resolve('node_modules/.bin/next'), ['dev', '-p', String(port)], { env, stdio: 'inherit' });
}
const stop = () => { next.kill('SIGTERM'); void mock.stop().finally(() => process.exit(0)); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
next.on('exit', (code) => { void mock.stop().finally(() => process.exit(code ?? 0)); });
