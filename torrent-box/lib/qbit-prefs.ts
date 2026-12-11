import { pbkdf2Sync, randomBytes } from 'node:crypto';
import type { Config } from './config';

// Everything qbit-init needs to configure qBittorrent, as pure functions (so it can be tested without an engine).

/** qBittorrent's stored WebUI password format: PBKDF2-HMAC-SHA512, 100000 iterations, 16-byte salt, 64-byte key. */
export function qbitPasswordField(password: string, salt: Buffer = randomBytes(16)): string {
  const key = pbkdf2Sync(password, salt, 100_000, 64, 'sha512');
  return `@ByteArray(${salt.toString('base64')}:${key.toString('base64')})`;
}

/** The preferences the app needs, as sent to /api/v2/app/setPreferences. Unknown keys are ignored by qBittorrent. */
export function desiredPreferences(cfg: Config): Record<string, unknown> {
  return {
    // where things go
    save_path: cfg.managedDir,
    temp_path: `${cfg.downloadsDir}/incomplete`,
    temp_path_enabled: true,
    auto_tmm_enabled: false,
    // queueing: extra downloads wait their turn
    queueing_enabled: true,
    max_active_downloads: cfg.maxActiveDownloads,
    max_active_torrents: Math.max(cfg.maxActiveDownloads + 2, 5),
    max_active_uploads: 3,
    // seeding limits: stop (never delete) when reached
    max_ratio_enabled: cfg.seedRatioLimit > 0,
    max_ratio: cfg.seedRatioLimit,
    max_seeding_time_enabled: cfg.seedTimeLimitMinutes > 0,
    max_seeding_time: cfg.seedTimeLimitMinutes,
    max_ratio_act: 0,
    // peer connections on a fixed port, no UPnP
    listen_port: cfg.torrentPort,
    random_port: false,
    upnp: false,
    // WebUI: authentication always on, protections on, only the app's hostnames accepted
    bypass_local_auth: false,
    bypass_auth_subnet_whitelist_enabled: false,
    web_ui_host_header_validation_enabled: true,
    web_ui_domain_list: 'qbittorrent;localhost;127.0.0.1',
    web_ui_csrf_protection_enabled: true,
    web_ui_clickjacking_protection_enabled: true,
    web_ui_upnp: false,
    web_ui_username: cfg.qbitUsername,
  };
}

/**
 * Seeds qBittorrent.conf BEFORE the engine's first start, so the WebUI password is ours from the very first second
 * (no temporary password, no default password). Leaves an existing password alone.
 */
export function seedConf(existing: string | null, opts: { username: string; password: string; salt?: Buffer }): { text: string; changed: boolean } {
  const text = existing ?? '';
  if (/^WebUI\\Password_PBKDF2=/m.test(text)) return { text, changed: false };
  const lines = [
    `WebUI\\Username=${opts.username}`,
    `WebUI\\Password_PBKDF2="${qbitPasswordField(opts.password, opts.salt)}"`,
    'WebUI\\LocalHostAuth=true',
  ];
  let out = text;
  if (!/^\[LegalNotice\]/m.test(out)) out = `[LegalNotice]\nAccepted=true\n\n${out}`;
  if (/^\[Preferences\]/m.test(out)) {
    // drop any old username line, then insert ours right under the section header
    out = out.replace(/^WebUI\\Username=.*\n?/m, '').replace(/^\[Preferences\]\s*\n/m, `[Preferences]\n${lines.join('\n')}\n`);
  } else {
    out = `${out.trimEnd()}\n\n[Preferences]\n${lines.join('\n')}\n`;
  }
  return { text: out.replace(/^\n+/, ''), changed: true };
}
