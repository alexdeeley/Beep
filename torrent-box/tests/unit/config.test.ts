import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { ConfigError, loadConfig } from '@/lib/config';

const secret = () => randomBytes(32).toString('base64');
const good = () => ({
  PUBLIC_URL: 'https://torrents.example.com', APP_PASSWORD_HASH: '$argon2id$v=19$m=19456,t=2,p=1$abc$def',
  SESSION_SECRET: secret(), LINK_SECRET: secret(), QBIT_PASSWORD: 'a-long-random-string',
});

describe('loadConfig', () => {
  it('parses a minimal valid environment and applies the documented defaults', () => {
    const c = loadConfig(good());
    expect(c).toMatchObject({ sessionDays: 30, linkTtlMinutes: 60, maxActiveDownloads: 3, torrentPort: 51413, secureCookies: true, publicOrigin: 'https://torrents.example.com' });
    expect(c.retentionMs).toBe(72 * 3600e3);
    expect(c.managedDir.endsWith('/torrentbox')).toBe(true);
    expect(c.quotaBytes).toBe(200 * 1024 ** 3);
  });
  it('turns secure cookies off for plain http (local development)', () => {
    expect(loadConfig({ ...good(), PUBLIC_URL: 'http://localhost:3000' }).secureCookies).toBe(false);
  });
  it('lists every missing or invalid setting in one readable error', () => {
    try {
      loadConfig({ PUBLIC_URL: 'nope', SESSION_SECRET: 'short', STORAGE_QUOTA_GB: '-3' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const msg = (e as ConfigError).message;
      expect(msg).toMatch(/PUBLIC_URL/);
      expect(msg).toMatch(/APP_PASSWORD_HASH is missing/);
      expect(msg).toMatch(/SESSION_SECRET must be at least 32/);
      expect(msg).toMatch(/LINK_SECRET is missing/);
      expect(msg).toMatch(/QBIT_PASSWORD is missing/);
      expect(msg).toMatch(/STORAGE_QUOTA_GB/);
    }
  });
  it('rejects a plain password where an argon2id hash is expected', () => {
    expect(() => loadConfig({ ...good(), APP_PASSWORD_HASH: 'hunter2' })).toThrow(/argon2id/);
  });
  it('requires different session and link secrets', () => {
    const s = secret();
    expect(() => loadConfig({ ...good(), SESSION_SECRET: s, LINK_SECRET: s })).toThrow(/different/);
  });
  it('rejects a per-torrent limit above the quota', () => {
    expect(() => loadConfig({ ...good(), STORAGE_QUOTA_GB: '10', MAX_TORRENT_SIZE_GB: '20' })).toThrow(/MAX_TORRENT_SIZE_GB/);
  });
  it('treats empty values as unset', () => {
    expect(loadConfig({ ...good(), SESSION_DAYS: '' }).sessionDays).toBe(30);
  });
});
