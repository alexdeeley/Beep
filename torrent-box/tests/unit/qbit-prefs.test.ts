import { describe, expect, it } from 'vitest';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { desiredPreferences, qbitPasswordField, seedConf } from '@/lib/qbit-prefs';
import { loadConfig } from '@/lib/config';

const cfg = loadConfig({
  PUBLIC_URL: 'https://t.example.com', APP_PASSWORD_HASH: '$argon2id$x', SESSION_SECRET: randomBytes(32).toString('base64'), LINK_SECRET: randomBytes(32).toString('base64'),
  QBIT_PASSWORD: 'long-random-password', MAX_ACTIVE_DOWNLOADS: '2', SEED_RATIO_LIMIT: '1.5', SEED_TIME_LIMIT_MINUTES: '30', TORRENT_PORT: '40000', DOWNLOADS_DIR: '/downloads',
});

describe('qbitPasswordField', () => {
  it('uses qBittorrent’s PBKDF2-HMAC-SHA512 / 100000 iteration format (verified against a real engine in the live test)', () => {
    const salt = Buffer.from('0123456789abcdef');
    const field = qbitPasswordField('secret', salt);
    const m = /^@ByteArray\(([^:]+):([^)]+)\)$/.exec(field)!;
    expect(Buffer.from(m[1]!, 'base64').equals(salt)).toBe(true);
    expect(Buffer.from(m[2]!, 'base64').equals(pbkdf2Sync('secret', salt, 100000, 64, 'sha512'))).toBe(true);
  });
});

describe('desiredPreferences', () => {
  const p = desiredPreferences(cfg);
  it('sets paths, queueing, seeding limits that stop (not delete), and a fixed port with UPnP off', () => {
    expect(p).toMatchObject({
      save_path: '/downloads/torrentbox', temp_path: '/downloads/incomplete', temp_path_enabled: true,
      queueing_enabled: true, max_active_downloads: 2,
      max_ratio_enabled: true, max_ratio: 1.5, max_seeding_time_enabled: true, max_seeding_time: 30, max_ratio_act: 0,
      listen_port: 40000, random_port: false, upnp: false,
    });
  });
  it('locks the WebUI down', () => {
    expect(p).toMatchObject({ bypass_local_auth: false, bypass_auth_subnet_whitelist_enabled: false, web_ui_host_header_validation_enabled: true, web_ui_csrf_protection_enabled: true, web_ui_clickjacking_protection_enabled: true });
    expect(String(p.web_ui_domain_list)).toContain('qbittorrent');
  });
  it('disables the seeding limits when set to 0', () => {
    const q = desiredPreferences({ ...cfg, seedRatioLimit: 0, seedTimeLimitMinutes: 0 });
    expect(q).toMatchObject({ max_ratio_enabled: false, max_seeding_time_enabled: false });
  });
});

describe('seedConf', () => {
  const opts = { username: 'admin', password: 'pw', salt: Buffer.alloc(16, 1) };
  it('creates a complete config from nothing, accepting the legal notice', () => {
    const { text, changed } = seedConf(null, opts);
    expect(changed).toBe(true);
    expect(text).toMatch(/\[LegalNotice\]\nAccepted=true/);
    expect(text).toMatch(/\[Preferences\]\nWebUI\\Username=admin\nWebUI\\Password_PBKDF2="@ByteArray\(/);
  });
  it('adds credentials to an existing config without losing other settings', () => {
    const { text } = seedConf('[BitTorrent]\nSession\\Port=1\n\n[Preferences]\nDownloads\\SavePath=/x\nWebUI\\Username=old\n', opts);
    expect(text).toMatch(/Session\\Port=1/);
    expect(text).toMatch(/Downloads\\SavePath=\/x/);
    expect(text.match(/WebUI\\Username=/g)).toHaveLength(1);
    expect(text).toMatch(/WebUI\\Username=admin/);
  });
  it('is idempotent: an existing password is left alone', () => {
    const first = seedConf(null, opts).text;
    const again = seedConf(first, { ...opts, password: 'different' });
    expect(again.changed).toBe(false);
    expect(again.text).toBe(first);
  });
});
