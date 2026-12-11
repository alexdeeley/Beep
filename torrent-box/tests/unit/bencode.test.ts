import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { BencodeError, encode, parseTorrentFile } from '@/lib/bencode';
import { MULTI, SINGLE } from '../fixtures/torrents';

describe('parseTorrentFile', () => {
  it('computes the info-hash of a single-file torrent (checked against an independent SHA-1)', () => {
    expect(parseTorrentFile(SINGLE.buf)).toEqual({ name: 'hello.txt', hash: SINGLE.hash, sizeBytes: 5, fileCount: 1 });
  });
  it('sums a multi-file torrent', () => {
    expect(parseTorrentFile(MULTI.buf)).toEqual({ name: 'myset', hash: MULTI.hash, sizeBytes: 350, fileCount: 2 });
  });
  it('hashes the exact bytes of the info dictionary, not a re-encoding of it', () => {
    // The same dictionary with keys in a non-canonical order must hash differently from the canonical one.
    const raw = Buffer.from('d4:infod4:name1:x6:lengthi1e12:piece lengthi16384e6:pieces20:abcdefghijklmnopqrstee');
    const r = parseTorrentFile(raw);
    const infoBytes = raw.subarray(raw.indexOf('d4:name'), raw.length - 1);
    expect(r.hash).toBe(createHash('sha1').update(infoBytes).digest('hex'));
  });
  it('handles a v2-only torrent (file tree) by truncating the SHA-256', () => {
    const buf = encode({ info: { 'file tree': { 'a.bin': { '': { length: 1234, 'pieces root': Buffer.alloc(32) } } }, 'meta version': 2, name: Buffer.from('v2set'), 'piece length': 16384 } });
    const r = parseTorrentFile(buf);
    expect(r).toMatchObject({ name: 'v2set', sizeBytes: 1234, fileCount: 1 });
    expect(r.hash).toHaveLength(40);
  });
  it.each([
    ['not bencode at all', Buffer.from('hello world')],
    ['an empty buffer', Buffer.alloc(0)],
    ['a list', Buffer.from('le')],
    ['no info dictionary', Buffer.from('d8:announce3:fooe')],
    ['info that is not a dictionary', Buffer.from('d4:infoi5ee')],
    ['no pieces', encode({ info: { length: 1, name: Buffer.from('x') } })],
    ['truncated data', SINGLE.buf.subarray(0, SINGLE.buf.length - 6)],
  ])('rejects %s', (_label, buf) => {
    expect(() => parseTorrentFile(buf)).toThrow(BencodeError);
  });
  it('refuses absurdly deep nesting', () => {
    const deep = Buffer.from('l'.repeat(200) + 'e'.repeat(200));
    expect(() => parseTorrentFile(deep)).toThrow(BencodeError);
  });
});
