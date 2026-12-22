import { SignJWT, exportJWK, generateKeyPair, type JWK } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuthError, requireAdmin, sameOrigin, teamHost } from '../../src/worker/auth';
import type { Env } from '../../src/worker/env';

const TEAM = 'alex.cloudflareaccess.com', AUD = 'aud-tag-123';
let priv: CryptoKey, other: CryptoKey, jwks: string;

beforeAll(async () => {
  const a = await generateKeyPair('RS256', { extractable: true }), b = await generateKeyPair('RS256');
  priv = a.privateKey as CryptoKey; other = b.privateKey as CryptoKey;
  const jwk: JWK = { ...(await exportJWK(a.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  jwks = JSON.stringify({ keys: [jwk] });
});

const env = (over: Partial<Env> = {}): Env => ({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ACCESS_JWKS_JSON: jwks, ...over } as Env);
const sign = (o: { key?: CryptoKey; aud?: string; iss?: string; exp?: string | number; email?: string | null; alg?: string; kid?: string } = {}) => {
  const claims: Record<string, unknown> = o.email === null ? {} : { email: o.email ?? 'alex@example.com' };
  return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: o.kid ?? 'k1' }).setIssuer(o.iss ?? `https://${TEAM}`).setAudience(o.aud ?? AUD).setIssuedAt().setExpirationTime(o.exp ?? '5m').sign(o.key ?? priv);
};
const req = (token?: string) => new Request('https://podcast.deeley.org/api/admin/me', { headers: token ? { 'cf-access-jwt-assertion': token } : {} });
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return e instanceof AuthError ? e.status : -1; } };

describe('requireAdmin (Cloudflare Access token check)', () => {
  it('accepts a valid token and returns the email', async () => expect(await requireAdmin(req(await sign()), env())).toEqual({ email: 'alex@example.com' }));
  it('refuses when there is no token', async () => expect(await status(requireAdmin(req(), env()))).toBe(401));
  it('refuses a token for another application (wrong audience)', async () => expect(await status(requireAdmin(req(await sign({ aud: 'someone-else' })), env()))).toBe(401));
  it('refuses a token from another team (wrong issuer)', async () => expect(await status(requireAdmin(req(await sign({ iss: 'https://evil.cloudflareaccess.com' })), env()))).toBe(401));
  it('refuses an expired token', async () => expect(await status(requireAdmin(req(await sign({ exp: Math.floor(Date.now() / 1000) - 60 })), env()))).toBe(401));
  it('refuses a token signed with a different key', async () => expect(await status(requireAdmin(req(await sign({ key: other })), env()))).toBe(401));
  it('refuses a token with no email', async () => expect(await status(requireAdmin(req(await sign({ email: null })), env()))).toBe(401));
  it('refuses garbage and unsigned tokens', async () => {
    expect(await status(requireAdmin(req('not.a.jwt'), env()))).toBe(401);
    const unsigned = `${btoa('{"alg":"none"}')}.${btoa(JSON.stringify({ email: 'a@b.c', aud: AUD, iss: `https://${TEAM}` }))}.`;
    expect(await status(requireAdmin(req(unsigned), env()))).toBe(401);
  });
  it('fails closed when Access is not configured', async () => {
    expect(await status(requireAdmin(req(await sign()), env({ ACCESS_AUD: '' })))).toBe(503);
    expect(await status(requireAdmin(req(await sign()), env({ ACCESS_TEAM_DOMAIN: undefined })))).toBe(503);
  });
  it('enforces the optional email allow-list', async () => {
    expect(await status(requireAdmin(req(await sign()), env({ ADMIN_EMAILS: 'someone@else.com' })))).toBe(403);
    expect(await status(requireAdmin(req(await sign()), env({ ADMIN_EMAILS: 'Alex@Example.com, x@y.z' })))).toBe(200);
  });
  it('accepts the team domain with or without https://', () => expect(teamHost('https://a.cloudflareaccess.com/')).toBe('a.cloudflareaccess.com'));
});

describe('sameOrigin', () => {
  const r = (method: string, origin?: string) => new Request('https://podcast.deeley.org/api/admin/x', { method, headers: origin ? { origin } : {} });
  it('lets reads through and blocks cross-site writes', () => {
    expect(sameOrigin(r('GET'))).toBe(true);
    expect(sameOrigin(r('POST', 'https://podcast.deeley.org'))).toBe(true);
    expect(sameOrigin(r('POST', 'https://evil.example'))).toBe(false);
    expect(sameOrigin(r('POST'))).toBe(false);
    expect(sameOrigin(r('DELETE', 'null'))).toBe(false);
  });
});
