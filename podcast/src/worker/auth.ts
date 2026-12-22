import { createLocalJWKSet, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { Env } from './env';

// Cloudflare Access puts a signed JWT in the Cf-Access-Jwt-Assertion header of every request that passed the Access policy.
// Hiding the admin screens is not security, so the Worker verifies that token itself on every admin route, and refuses
// everything (fail closed) when Access has not been configured.

export interface AdminUser { email: string }
export class AuthError extends Error { constructor(public status: 401 | 403 | 503, message: string) { super(message); } }

let remote: { team: string; getKey: JWTVerifyGetKey } | null = null;
let local: { json: string; getKey: JWTVerifyGetKey } | null = null;

function keySet(env: Env, team: string): JWTVerifyGetKey {
  if (env.ACCESS_JWKS_JSON) {
    if (!local || local.json !== env.ACCESS_JWKS_JSON) local = { json: env.ACCESS_JWKS_JSON, getKey: createLocalJWKSet(JSON.parse(env.ACCESS_JWKS_JSON)) };
    return local.getKey;
  }
  if (!remote || remote.team !== team) remote = { team, getKey: createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`), { cooldownDuration: 30_000, cacheMaxAge: 6 * 3600_000 }) };
  return remote.getKey;
}

export const teamHost = (v: string): string => v.replace(/^https?:\/\//, '').replace(/\/+$/, '');

export async function requireAdmin(request: Request, env: Env): Promise<AdminUser> {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) throw new AuthError(503, 'Admin is switched off until Cloudflare Access is configured (see DEPLOY.md, step 5).');
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) throw new AuthError(401, 'Sign in through Cloudflare Access.');
  const team = teamHost(env.ACCESS_TEAM_DOMAIN);
  let email = '';
  try {
    const { payload } = await jwtVerify(token, keySet(env, team), { issuer: `https://${team}`, audience: env.ACCESS_AUD, algorithms: ['RS256'] });
    email = String((payload as { email?: string }).email ?? '').toLowerCase();
    if (!email) throw new Error('no email in token');
  } catch {
    throw new AuthError(401, 'Your Access session is not valid. Reload and sign in again.');
  }
  const allow = (env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (allow.length && !allow.includes(email)) throw new AuthError(403, 'This account is not allowed to administer the podcast.');
  return { email };
}

/** State-changing admin requests must come from the site itself. */
export function sameOrigin(request: Request): boolean {
  if (request.method === 'GET' || request.method === 'HEAD') return true;
  const origin = request.headers.get('origin');
  return origin !== null && origin === new URL(request.url).origin;
}
