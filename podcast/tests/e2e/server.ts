import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

export const PORT = 8799;
export const BASE = `http://127.0.0.1:${PORT}`;
export const TEAM = 'test-team.cloudflareaccess.com';
export const AUD = 'e2e-audience-tag';

let child: ChildProcess | null = null;
let key: CryptoKey;
export const logs: string[] = [];

export async function startServer(): Promise<void> {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  key = privateKey as CryptoKey;
  const jwks = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: 'e2e', alg: 'RS256', use: 'sig' }] });
  writeFileSync('.dev.vars', [`ACCESS_TEAM_DOMAIN=${TEAM}`, `ACCESS_AUD=${AUD}`, `ACCESS_JWKS_JSON='${jwks}'`, `SITE_URL=${BASE}`, 'ADMIN_EMAILS='].join('\n') + '\n');
  rmSync('.dev', { recursive: true, force: true }); mkdirSync('.dev', { recursive: true });
  if (!existsSync('public/admin/index.html')) execFileSync('npx', ['vite', 'build'], { stdio: 'inherit' });
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'podcast-db', '--local', '--persist-to', '.dev/state'], { stdio: 'pipe' });
  child = spawn('npx', ['wrangler', 'dev', '--local', '--ip', '127.0.0.1', '--port', String(PORT), '--inspector-port', '9339', '--persist-to', '.dev/state', '--test-scheduled'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  child.stdout!.on('data', (d) => logs.push(String(d))); child.stderr!.on('data', (d) => logs.push(String(d)));
  const t0 = Date.now();
  for (;;) {
    try { if ((await fetch(`${BASE}/robots.txt`)).ok) return; } catch { /* not up yet */ }
    if (Date.now() - t0 > 120_000) throw new Error(`Worker did not start:\n${logs.join('')}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

// wrangler starts workerd as a grandchild, so stop the whole process group that this file started.
export function stopServer(): void { try { if (child?.pid) process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ } rmSync('.dev.vars', { force: true }); }

export const token = (email = 'alex@example.com', over: { aud?: string } = {}) =>
  new SignJWT({ email }).setProtectedHeader({ alg: 'RS256', kid: 'e2e' }).setIssuer(`https://${TEAM}`).setAudience(over.aud ?? AUD).setIssuedAt().setExpirationTime('10m').sign(key);

/** Calls the admin API the way the admin page does: with an Access token and a same-origin Origin header. */
export async function admin(path: string, init: { method?: string; json?: unknown; body?: BodyInit; headers?: Record<string, string>; auth?: boolean } = {}): Promise<{ status: number; body: any; res: Response }> {
  const headers: Record<string, string> = { origin: BASE, ...(init.headers ?? {}) };
  if (init.auth !== false) headers['cf-access-jwt-assertion'] = await token();
  let body = init.body;
  if (init.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(init.json); }
  const res = await fetch(`${BASE}/api/admin/${path}`, { method: init.method ?? 'GET', headers, body });
  const text = await res.text();
  let parsed: any = text; try { parsed = JSON.parse(text); } catch { /* html or empty */ }
  return { status: res.status, body: parsed, res };
}

export const serverErrors = (): string[] => logs.join('').split('\n').filter((l) => /ERROR|Error|error/.test(l) && !/ECONNRESET/.test(l)).slice(0, 12);
