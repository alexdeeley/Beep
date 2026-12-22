import { describe, expect, it } from 'vitest';
import { APPLE_CATEGORIES, categoryProblem } from '../../src/shared/categories';
import { cdata, escapeXml, formatDuration, isHttpUrl, parseRange, slugify, stripToText, textToHtml, uuid5 } from '../../src/shared/util';
import { artworkProblem, imageInfo } from '../../src/worker/image';
import { parseSettings } from '../../src/worker/settings';
import { DEFAULT_SETTINGS } from '../../src/shared/types';

describe('slugify', () => {
  it('makes tidy addresses', () => {
    expect(slugify('How To Be… Curious?!')).toBe('how-to-be-curious');
    expect(slugify('  Ünïcode & Café  ')).toBe('unicode-and-cafe');
    expect(slugify('***')).toBe('episode');
  });
});

describe('parseRange', () => {
  it('serves the whole file when there is no Range header', () => expect(parseRange(null, 1000)).toBeNull());
  it('parses ordinary, open-ended and suffix ranges', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=900-', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=500-5000', 1000)).toEqual({ start: 500, end: 999 });
  });
  it('flags unsatisfiable ranges', () => {
    expect(parseRange('bytes=1000-1100', 1000)).toBe('invalid');
    expect(parseRange('bytes=50-10', 1000)).toBe('invalid');
  });
});

describe('xml helpers', () => {
  it('escapes markup', () => expect(escapeXml('a & b < c > "d"')).toBe('a &amp; b &lt; c &gt; &quot;d&quot;'));
  it('keeps a CDATA section intact even when the text contains ]]>', () => {
    const out = cdata('x ]]> y');
    expect(out.startsWith('<![CDATA[') && out.endsWith(']]>')).toBe(true);
    expect(out.replace(/<!\[CDATA\[|\]\]>/g, '')).toContain('x ]]');
  });
  it('strips control characters that make XML invalid', () => expect(cdata('a\u0001b')).toBe('<![CDATA[ab]]>'));
});

describe('text helpers', () => {
  it('turns notes into safe paragraphs and links', () => {
    const html = textToHtml('Hello <script>alert(1)</script>\n\nSee https://example.com/x?a=1&b=2 now');
    expect(html).not.toContain('<script>');
    expect(html).toContain('<a href="https://example.com/x?a=1&amp;b=2"');
    expect(html.match(/<p>/g)?.length).toBe(2);
  });
  it('shortens summaries', () => expect(stripToText('word '.repeat(200), 50).length).toBeLessThanOrEqual(51));
  it('formats durations', () => { expect(formatDuration(65)).toBe('1:05'); expect(formatDuration(3725)).toBe('1:02:05'); });
  it('accepts only web addresses', () => { expect(isHttpUrl('https://a.b')).toBe(true); expect(isHttpUrl('javascript:alert(1)')).toBe(false); });
});

describe('uuid5', () => {
  it('matches the published podcast:guid test vector', async () => {
    // The podcast namespace spec's own example: feed https://mp3s.nashownotes.com/pc20rss.xml
    expect(await uuid5('mp3s.nashownotes.com/pc20rss.xml', 'ead4c236-bf58-58c6-a2c6-a6b28d128cb6')).toBe('917393e3-1b1e-5cef-ace4-edaa54e1f810');
    expect(await uuid5('podcast.deeley.org/feed.xml', 'ead4c236-bf58-58c6-a2c6-a6b28d128cb6')).toBe('0a8cb1e1-e4a4-52b5-a001-703f291dcda3'); // cross-checked with Python's uuid5
  });
});

describe('categories', () => {
  it('accepts real Apple categories and rejects made-up ones', () => {
    expect(categoryProblem('Society & Culture', '')).toBeNull();
    expect(categoryProblem('Arts', 'Design')).toBeNull();
    expect(categoryProblem('Arts', 'Underwater Basket Weaving')).not.toBeNull();
    expect(categoryProblem('Nonsense', '')).not.toBeNull();
    expect(Object.keys(APPLE_CATEGORIES).length).toBeGreaterThan(15);
  });
});

const png = (w: number, h: number) => { const b = new Uint8Array(33); b.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]); const dv = new DataView(b.buffer); dv.setUint32(16, w); dv.setUint32(20, h); return b; };
const jpeg = (w: number, h: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0]);
describe('artwork checks', () => {
  it('reads PNG and JPEG sizes', () => {
    expect(imageInfo(png(3000, 3000))).toEqual({ type: 'png', width: 3000, height: 3000 });
    expect(imageInfo(jpeg(1400, 1400))).toEqual({ type: 'jpeg', width: 1400, height: 1400 });
    expect(imageInfo(new Uint8Array([1, 2, 3, 4, 5, 6]))).toBeNull();
  });
  it('enforces square and a minimum size', () => {
    expect(artworkProblem(imageInfo(png(3000, 3000)))).toBeNull();
    expect(artworkProblem(imageInfo(png(3000, 2000)))).toMatch(/square/);
    expect(artworkProblem(imageInfo(png(1000, 1000)))).toMatch(/1400/);
    expect(artworkProblem(null)).toMatch(/JPEG or PNG/);
  });
});

describe('settings validation', () => {
  it('accepts a good change and keeps the rest', () => {
    const r = parseSettings({ title: 'New Name', email: 'a@b.co' }, DEFAULT_SETTINGS);
    expect(r.value?.title).toBe('New Name'); expect(r.value?.author).toBe(DEFAULT_SETTINGS.author);
  });
  it('rejects bad input with plain-language messages', () => {
    expect(parseSettings({ email: 'nope' }, DEFAULT_SETTINGS).errors?.[0]).toMatch(/email/);
    expect(parseSettings({ title: '  ' }, DEFAULT_SETTINGS).errors?.[0]).toMatch(/title/);
    expect(parseSettings({ apple_url: 'https://evil.example/x' }, DEFAULT_SETTINGS).errors?.[0]).toMatch(/Apple/);
    expect(parseSettings({ spotify_url: 'https://open.spotify.com/show/abc' }, DEFAULT_SETTINGS).value?.spotify_url).toBe('https://open.spotify.com/show/abc');
    expect(parseSettings({ category: 'Arts', subcategory: 'Nope' }, DEFAULT_SETTINGS).errors?.length).toBe(1);
    expect(parseSettings({ social: { website: 'javascript:1' } }, DEFAULT_SETTINGS).errors?.[0]).toMatch(/website/);
  });
});
