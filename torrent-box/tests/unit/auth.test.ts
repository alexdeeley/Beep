import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { checkPassword, clientIp, LoginLimiter } from '@/lib/auth';
import { createSessionToken, readCookie, SESSION_COOKIE, sessionCookie, verifySessionToken } from '@/lib/session';

const cfg = { sessionSecret: randomBytes(32), sessionDays: 30, secureCookies: true };

describe('sessions', () => {
  it('round-trips and expires after SESSION_DAYS', async () => {
    const now = Date.now();
    const token = await createSessionToken(cfg, now);
    expect(await verifySessionToken(cfg, token, now + 29 * 86400e3)).toBe(true);
    expect(await verifySessionToken(cfg, token, now + 31 * 86400e3)).toBe(false);
  });
  it('is invalid under a different SESSION_SECRET (rotating it logs everyone out)', async () => {
    const token = await createSessionToken(cfg);
    expect(await verifySessionToken({ sessionSecret: randomBytes(32) }, token)).toBe(false);
  });
  it('rejects garbage and tampered tokens', async () => {
    const token = await createSessionToken(cfg);
    expect(await verifySessionToken(cfg, 'garbage')).toBe(false);
    expect(await verifySessionToken(cfg, undefined)).toBe(false);
    expect(await verifySessionToken(cfg, token.slice(0, -3) + 'abc')).toBe(false);
  });
  it('does not put anything readable in the cookie', async () => {
    const token = await createSessionToken(cfg);
    expect(token.split('.')).toHaveLength(5); // JWE compact serialisation
    expect(Buffer.from(token.split('.')[3] ?? '', 'base64url').toString()).not.toMatch(/"v"/);
  });
  it('sets HttpOnly, Secure, SameSite=Lax and a lifetime', () => {
    const c = sessionCookie(cfg, 'tok');
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/Secure/);
    expect(c).toMatch(/SameSite=Lax/);
    expect(c).toMatch(/Path=\//);
    expect(c).toMatch(`Max-Age=${30 * 86400}`);
    expect(sessionCookie({ ...cfg, secureCookies: false }, 'tok')).not.toMatch(/Secure/);
  });
  it('reads a named cookie out of a header', () => {
    expect(readCookie(`a=1; ${SESSION_COOKIE}=xyz; b=2`, SESSION_COOKIE)).toBe('xyz');
    expect(readCookie('a=1', SESSION_COOKIE)).toBeUndefined();
    expect(readCookie(null, SESSION_COOKIE)).toBeUndefined();
  });
});

describe('password', () => {
  it('verifies against an argon2id hash and never accepts a wrong password', async () => {
    const h = await hash('correct horse');
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(await checkPassword(h, 'correct horse')).toBe(true);
    expect(await checkPassword(h, 'wrong')).toBe(false);
    expect(await checkPassword('not-a-hash', 'x')).toBe(false);
  });
});

describe('LoginLimiter: 5 failures per IP per 15 minutes', () => {
  it('locks out the sixth attempt, with a wait time, and only for that IP', () => {
    const l = new LoginLimiter();
    const now = 1_000_000;
    for (let i = 0; i < 5; i++) { expect(l.retryAfter('1.1.1.1', now + i)).toBe(0); l.fail('1.1.1.1', now + i); }
    expect(l.retryAfter('1.1.1.1', now + 10)).toBeGreaterThan(14 * 60);
    expect(l.retryAfter('2.2.2.2', now + 10)).toBe(0);
  });
  it('lets the IP try again after 15 minutes', () => {
    const l = new LoginLimiter();
    for (let i = 0; i < 5; i++) l.fail('ip', 0);
    expect(l.retryAfter('ip', 14 * 60e3)).toBeGreaterThan(0);
    expect(l.retryAfter('ip', 15 * 60e3 + 1)).toBe(0);
  });
  it('a successful login clears the count', () => {
    const l = new LoginLimiter();
    for (let i = 0; i < 4; i++) l.fail('ip', 0);
    l.succeed('ip');
    l.fail('ip', 1);
    expect(l.retryAfter('ip', 2)).toBe(0);
  });
});

describe('clientIp', () => {
  const req = (xff?: string) => new Request('http://x', { headers: xff ? { 'x-forwarded-for': xff } : {} });
  it('uses the right-most X-Forwarded-For entry (the one Caddy added) when the proxy is trusted', () => {
    expect(clientIp(req('6.6.6.6, 9.9.9.9'), true)).toBe('9.9.9.9');
  });
  it('ignores the header when the proxy is not trusted', () => {
    expect(clientIp(req('6.6.6.6'), false)).toBe('direct');
  });
});
