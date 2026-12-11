import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { signLink, verifyLink } from '@/lib/signing';

const secret = randomBytes(32);
const H = 'a'.repeat(40);

describe('signed download links', () => {
  it('round-trips a payload', () => {
    const exp = Math.floor(Date.now() / 1000) + 600;
    const r = verifyLink(secret, signLink(secret, { h: H, f: 2, exp }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.payload).toMatchObject({ h: H, f: 2, exp });
  });
  it('supports whole-torrent zip links', () => {
    const r = verifyLink(secret, signLink(secret, { h: H, f: 'zip', exp: Math.floor(Date.now() / 1000) + 60 }));
    expect(r.ok && r.payload.f).toBe('zip');
  });
  it('gives every link a different nonce', () => {
    const exp = Math.floor(Date.now() / 1000) + 600;
    expect(signLink(secret, { h: H, f: 0, exp })).not.toBe(signLink(secret, { h: H, f: 0, exp }));
  });
  it('rejects an expired link', () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const token = signLink(secret, { h: H, f: 0, exp });
    expect(verifyLink(secret, token, Date.now() + 59_000).ok).toBe(true);
    expect(verifyLink(secret, token, Date.now() + 61_000)).toEqual({ ok: false, reason: 'expired' });
  });
  it('rejects a tampered payload (changed file index, hash or expiry)', () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const token = signLink(secret, { h: H, f: 0, exp });
    const [part, sig] = token.split('.') as [string, string];
    const payload = JSON.parse(Buffer.from(part, 'base64url').toString());
    for (const change of [{ f: 1 }, { h: 'b'.repeat(40) }, { exp: exp + 99999 }]) {
      const forged = Buffer.from(JSON.stringify({ ...payload, ...change })).toString('base64url');
      expect(verifyLink(secret, `${forged}.${sig}`)).toEqual({ ok: false, reason: 'bad-signature' });
    }
  });
  it('rejects a tampered or truncated signature', () => {
    const token = signLink(secret, { h: H, f: 0, exp: Math.floor(Date.now() / 1000) + 60 });
    expect(verifyLink(secret, token.slice(0, -2) + 'AA').ok).toBe(false);
    expect(verifyLink(secret, token.slice(0, -6)).ok).toBe(false);
  });
  it('rejects a token signed with another secret', () => {
    const token = signLink(randomBytes(32), { h: H, f: 0, exp: Math.floor(Date.now() / 1000) + 60 });
    expect(verifyLink(secret, token)).toEqual({ ok: false, reason: 'bad-signature' });
  });
  it.each(['', 'abc', 'a.b.c', '.', 'x'.repeat(5000), '..'])('rejects malformed token %j', (t) => {
    expect(verifyLink(secret, t).ok).toBe(false);
  });
});
