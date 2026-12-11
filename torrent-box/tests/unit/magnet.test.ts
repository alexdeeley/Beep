import { describe, expect, it } from 'vitest';
import { isHash, parseMagnet } from '@/lib/magnet';

const HEX = '0123456789abcdef0123456789abcdef01234567';

describe('parseMagnet', () => {
  it('accepts a 40-character hex hash and returns it lowercased', () => {
    const r = parseMagnet(`magnet:?xt=urn:btih:${HEX.toUpperCase()}&dn=Some+Linux+ISO&tr=udp%3A%2F%2Ftracker`);
    expect(r).toEqual({ ok: true, hash: HEX, name: 'Some Linux ISO' });
  });
  it('accepts a 32-character base32 hash and converts it to hex', () => {
    // base32 of 20 bytes 0x00..0x13
    const bytes = Buffer.from(Array.from({ length: 20 }, (_, i) => i));
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = ''; for (const x of bytes) bits += x.toString(2).padStart(8, '0');
    let b32 = ''; for (let i = 0; i < bits.length; i += 5) b32 += alphabet[parseInt(bits.slice(i, i + 5), 2)];
    expect(b32).toHaveLength(32);
    const r = parseMagnet(`magnet:?xt=urn:btih:${b32}`);
    expect(r).toMatchObject({ ok: true, hash: bytes.toString('hex') });
  });
  it('accepts a v2 btmh hash (truncated to 160 bits)', () => {
    const v2 = 'ab'.repeat(32);
    const r = parseMagnet(`magnet:?xt=urn:btmh:1220${v2}`);
    expect(r).toMatchObject({ ok: true, hash: 'ab'.repeat(20) });
  });
  it('accepts a hybrid link with both hashes', () => {
    const r = parseMagnet(`magnet:?xt=urn:btih:${HEX}&xt=urn:btmh:1220${'cd'.repeat(32)}`);
    expect(r).toMatchObject({ ok: true, hash: HEX });
  });
  it.each([
    ['', /Paste a magnet link/],
    ['http://example.com/x', /starts with/],
    ['magnet:?dn=nothing', /no content hash/],
    ['magnet:?xt=urn:btih:xyz', /not valid/],
    [`magnet:?xt=urn:btih:${HEX.slice(0, 39)}`, /not valid/],
    [`magnet:?xt=urn:sha1:${HEX}`, /not valid/],
    [`magnet:?xt=urn:btmh:1220${'ab'.repeat(31)}`, /not valid/],
  ])('rejects %j with a plain message', (input, message) => {
    const r = parseMagnet(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(message);
  });
  it('rejects absurdly long input', () => {
    expect(parseMagnet(`magnet:?xt=urn:btih:${HEX}&dn=${'a'.repeat(9000)}`).ok).toBe(false);
  });
});

describe('isHash', () => {
  it('accepts 40 and 64 hex characters only', () => {
    expect(isHash(HEX)).toBe(true);
    expect(isHash('a'.repeat(64))).toBe(true);
    expect(isHash('a'.repeat(41))).toBe(false);
    expect(isHash('../../etc/passwd')).toBe(false);
    expect(isHash('')).toBe(false);
  });
});
