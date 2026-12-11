import path from 'node:path';
import { z } from 'zod';

const secret = (name: string) =>
  z
    .string({ error: `${name} is missing. Run “npm run gen-secrets” and copy the value into .env.` })
    .refine((s) => Buffer.from(s, 'base64').length >= 32, `${name} must be at least 32 random bytes, base64 encoded (run “npm run gen-secrets”).`);

const num = (def: number, opts: { min?: number; max?: number; int?: boolean } = {}) => {
  let n = z.coerce.number();
  if (opts.int) n = n.int();
  if (opts.min !== undefined) n = n.min(opts.min);
  if (opts.max !== undefined) n = n.max(opts.max);
  return n.default(def);
};

const bool = (def: boolean) =>
  z
    .preprocess((v) => (typeof v === 'string' ? ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()) : v), z.boolean())
    .default(def);

const schema = z.object({
  PUBLIC_URL: z.url({ error: 'PUBLIC_URL must be the full address of the app, for example https://torrents.example.com' }),
  APP_PASSWORD_HASH: z
    .string({ error: 'APP_PASSWORD_HASH is missing. Run “npm run hash-password” and copy the result into .env (in single quotes).' })
    .refine((s) => s.startsWith('$argon2id$'), 'APP_PASSWORD_HASH must be an argon2id hash (run “npm run hash-password”).'),
  SESSION_SECRET: secret('SESSION_SECRET'),
  LINK_SECRET: secret('LINK_SECRET'),
  SESSION_DAYS: num(30, { min: 1, max: 365 }),
  LINK_TTL_MINUTES: num(60, { min: 1, max: 24 * 60 }),

  QBIT_URL: z.url({ error: 'QBIT_URL must be the address of qBittorrent, for example http://qbittorrent:8080' }).default('http://qbittorrent:8080'),
  QBIT_USERNAME: z.string().min(1).default('admin'),
  QBIT_PASSWORD: z.string({ error: 'QBIT_PASSWORD is missing.' }).min(8, 'QBIT_PASSWORD should be a long random string (at least 8 characters).'),
  TORRENT_PORT: num(51413, { min: 1024, max: 65535, int: true }),

  DOWNLOADS_DIR: z.string().min(1).default('/downloads'),
  DATA_DIR: z.string().min(1).default('/data'),
  STORAGE_QUOTA_GB: num(200, { min: 0.01 }),
  MIN_FREE_DISK_GB: num(10, { min: 0 }),
  MAX_TORRENT_SIZE_GB: num(50, { min: 0.01 }),
  MAX_ACTIVE_DOWNLOADS: num(3, { min: 1, int: true }),
  RETENTION_HOURS: num(72, { min: 0.01 }),
  CLEANUP_INTERVAL_MINUTES: num(10, { min: 0.1 }),
  SEED_RATIO_LIMIT: num(1.0, { min: 0 }),
  SEED_TIME_LIMIT_MINUTES: num(60, { min: 0, int: true }),
  TRUST_PROXY: bool(true),
});

export type Config = {
  publicUrl: string;
  publicOrigin: string;
  secureCookies: boolean;
  passwordHash: string;
  sessionSecret: Buffer;
  linkSecret: Buffer;
  sessionDays: number;
  linkTtlMinutes: number;
  qbitUrl: string;
  qbitUsername: string;
  qbitPassword: string;
  torrentPort: number;
  downloadsDir: string;
  /** Where qBittorrent puts the app's downloads (DOWNLOADS_DIR/torrentbox). */
  managedDir: string;
  dataDir: string;
  quotaBytes: number;
  minFreeBytes: number;
  maxTorrentBytes: number;
  maxActiveDownloads: number;
  retentionMs: number;
  cleanupIntervalMs: number;
  seedRatioLimit: number;
  seedTimeLimitMinutes: number;
  trustProxy: boolean;
};

export const CATEGORY = 'torrentbox';
const GB = 1024 ** 3;

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Torrent Box is not configured correctly:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // An empty value in .env means "not set", so defaults and "missing" messages apply.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = schema.safeParse(cleaned);
  const problems: string[] = [];
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.') || 'config';
      problems.push(issue.message.includes(key) ? issue.message : `${key}: ${issue.message}`);
    }
  }
  if (parsed.success) {
    const e = parsed.data;
    if (e.SESSION_SECRET === e.LINK_SECRET) problems.push('LINK_SECRET must be different from SESSION_SECRET.');
    if (e.MAX_TORRENT_SIZE_GB > e.STORAGE_QUOTA_GB) problems.push('MAX_TORRENT_SIZE_GB cannot be larger than STORAGE_QUOTA_GB.');
  }
  if (!parsed.success || problems.length) throw new ConfigError(problems);
  const e = parsed.data;
  const origin = new URL(e.PUBLIC_URL);
  return {
    publicUrl: e.PUBLIC_URL.replace(/\/+$/, ''),
    publicOrigin: origin.origin,
    secureCookies: origin.protocol === 'https:',
    passwordHash: e.APP_PASSWORD_HASH,
    sessionSecret: Buffer.from(e.SESSION_SECRET, 'base64'),
    linkSecret: Buffer.from(e.LINK_SECRET, 'base64'),
    sessionDays: e.SESSION_DAYS,
    linkTtlMinutes: e.LINK_TTL_MINUTES,
    qbitUrl: e.QBIT_URL.replace(/\/+$/, ''),
    qbitUsername: e.QBIT_USERNAME,
    qbitPassword: e.QBIT_PASSWORD,
    torrentPort: e.TORRENT_PORT,
    downloadsDir: path.resolve(e.DOWNLOADS_DIR),
    managedDir: path.join(path.resolve(e.DOWNLOADS_DIR), CATEGORY),
    dataDir: path.resolve(e.DATA_DIR),
    quotaBytes: e.STORAGE_QUOTA_GB * GB,
    minFreeBytes: e.MIN_FREE_DISK_GB * GB,
    maxTorrentBytes: e.MAX_TORRENT_SIZE_GB * GB,
    maxActiveDownloads: e.MAX_ACTIVE_DOWNLOADS,
    retentionMs: e.RETENTION_HOURS * 3600e3,
    cleanupIntervalMs: e.CLEANUP_INTERVAL_MINUTES * 60e3,
    seedRatioLimit: e.SEED_RATIO_LIMIT,
    seedTimeLimitMinutes: e.SEED_TIME_LIMIT_MINUTES,
    trustProxy: e.TRUST_PROXY,
  };
}

let cached: Config | null = null;
/** Parsed once per process. Throws ConfigError with a readable list when something is wrong. */
export function getConfig(): Config {
  if (!cached) cached = loadConfig();
  return cached;
}
export function resetConfigForTests(): void { cached = null; }
