// Sets up qBittorrent. Idempotent: safe to run on every start.
//
//   qbit-init seed    BEFORE qBittorrent starts: writes the WebUI username and password (from QBIT_PASSWORD) into
//                     /config/qBittorrent/qBittorrent.conf, so the engine never has a default or temporary password.
//   qbit-init apply   AFTER qBittorrent is healthy (default): signs in and sets the app's preferences through the API.
//
// If an engine already exists with a different password you can pass the one it prints in its log as
// QBIT_TEMP_PASSWORD once; "apply" then signs in with that and switches to QBIT_PASSWORD.
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, CATEGORY } from '../lib/config';
import { QbitClient, QbitError } from '../lib/qbittorrent';
import { desiredPreferences, seedConf } from '../lib/qbit-prefs';

const mode = process.argv[2] === 'seed' ? 'seed' : 'apply';
const say = (m: string) => console.log(`[qbit-init] ${m}`);

async function seed(): Promise<void> {
  // Only the engine credentials are needed here, so this works before the rest of the configuration is filled in.
  const username = process.env.QBIT_USERNAME || 'admin';
  const password = process.env.QBIT_PASSWORD;
  if (!password || password.length < 8) throw new Error('QBIT_PASSWORD is missing or too short (run "npm run gen-secrets").');
  const dir = process.env.QBIT_CONFIG_DIR ?? '/config';
  const uid = Number(process.env.PUID ?? 1000), gid = Number(process.env.PGID ?? 1000);
  // The linuxserver.io image keeps its settings in /config/qBittorrent/qBittorrent.conf; a plain `--profile=/config` layout uses
  // /config/qBittorrent/config/qBittorrent.conf. The second file is inert when it is not the one in use.
  for (const file of [path.join(dir, 'qBittorrent', 'qBittorrent.conf'), path.join(dir, 'qBittorrent', 'config', 'qBittorrent.conf')]) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const existing = await fs.readFile(file, 'utf8').catch(() => null);
    const { text, changed } = seedConf(existing, { username, password });
    if (!changed) { say(`${file} already has a WebUI password; leaving it alone.`); continue; }
    await fs.writeFile(file, text, { mode: 0o600 });
    // the engine runs as PUID:PGID; hand the file over so it can rewrite it
    await fs.chown(path.dirname(file), uid, gid).catch(() => {});
    await fs.chown(file, uid, gid).catch(() => {});
    say(`wrote WebUI credentials to ${file}`);
  }
}

async function waitForEngine(base: string): Promise<void> {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`${base}/api/v2/app/webapiVersion`, { signal: AbortSignal.timeout(3000) });
      if (r.status === 200 || r.status === 403) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error('qBittorrent did not become reachable within 3 minutes.');
}

async function apply(): Promise<void> {
  const cfg = loadConfig();
  await waitForEngine(cfg.qbitUrl);
  let client = new QbitClient({ baseUrl: cfg.qbitUrl, username: cfg.qbitUsername, password: cfg.qbitPassword });
  try {
    await client.webApiVersion();
  } catch (e) {
    const temp = process.env.QBIT_TEMP_PASSWORD;
    if (!(e instanceof QbitError && e.code === 'ENGINE_AUTH') || !temp) {
      if (e instanceof QbitError && e.code === 'ENGINE_AUTH') {
        throw new Error('Could not sign in with QBIT_PASSWORD. If qBittorrent was started before, run once with QBIT_TEMP_PASSWORD set to the temporary password in its log (docker compose logs qbittorrent).');
      }
      throw e;
    }
    say('signing in with the temporary password to switch to QBIT_PASSWORD');
    client = new QbitClient({ baseUrl: cfg.qbitUrl, username: cfg.qbitUsername, password: temp });
    await client.setPreferences({ web_ui_username: cfg.qbitUsername, web_ui_password: cfg.qbitPassword });
    client = new QbitClient({ baseUrl: cfg.qbitUrl, username: cfg.qbitUsername, password: cfg.qbitPassword });
  }
  await client.setPreferences(desiredPreferences(cfg));
  await client.ensureCategory(cfg.managedDir);
  // The WebUI preferences above only take effect for new logins: prove the password still works.
  const check = new QbitClient({ baseUrl: cfg.qbitUrl, username: cfg.qbitUsername, password: cfg.qbitPassword });
  say(`qBittorrent ${await check.appVersion()} (Web API ${await check.webApiVersion()}) is configured: category "${CATEGORY}", save path ${cfg.managedDir}`);
}

try {
  await (mode === 'seed' ? seed() : apply());
} catch (e) {
  console.error(`[qbit-init] ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
