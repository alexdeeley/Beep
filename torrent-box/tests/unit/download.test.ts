import { describe, expect, it } from 'vitest';
import { contentDisposition, contentTypeFor, parseRange } from '@/lib/download';

describe('parseRange', () => {
  it.each([
    [null, 1000, null],
    ['bytes=0-99', 1000, { start: 0, end: 99 }],
    ['bytes=900-', 1000, { start: 900, end: 999 }],
    ['bytes=-100', 1000, { start: 900, end: 999 }],
    ['bytes=500-5000', 1000, { start: 500, end: 999 }],
    ['bytes=0-0', 1000, { start: 0, end: 0 }],
    ['bytes=1000-', 1000, 'invalid'],
    ['bytes=50-10', 1000, 'invalid'],
    ['bytes=-', 1000, 'invalid'],
    ['bytes=abc', 1000, 'invalid'],
    ['bytes=-0', 1000, 'invalid'],
    ['bytes=0-5,10-15', 1000, null],
    ['items=0-5', 1000, null],
    ['bytes=0-5', 0, 'invalid'],
  ])('%j of %d bytes', (header, size, expected) => {
    expect(parseRange(header, size)).toEqual(expected);
  });
});

describe('contentDisposition', () => {
  it('encodes non-ASCII names with filename* and gives a safe ASCII fallback', () => {
    const d = contentDisposition('Café – 日本語 (1).mp4');
    expect(d).toContain("filename*=UTF-8''Caf%C3%A9%20%E2%80%93%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%281%29.mp4");
    expect(d).toMatch(/^attachment; filename="[\x20-\x7e]+"/);
  });
  it('neutralises quotes, slashes and newlines', () => {
    const d = contentDisposition('a"b\\c/d\r\ne.txt');
    expect(d).not.toMatch(/[\r\n]/);
    expect(d.split(';')[1]).toBe(' filename="a_b_c_d__e.txt"');
  });
});

describe('contentTypeFor', () => {
  it('never lets the browser render a download inline: everything but zip is octet-stream', () => {
    for (const name of ['x.MKV', 'x.mp4', 'x.mp3', 'x.pdf', 'x.png', 'x.html', 'x.txt', 'x.iso', 'x.weird']) expect(contentTypeFor(name)).toBe('application/octet-stream');
    expect(contentTypeFor('x.ZIP')).toBe('application/zip');
  });
});
