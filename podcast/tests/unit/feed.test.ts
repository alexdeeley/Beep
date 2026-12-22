import { describe, expect, it } from 'vitest';
import { checkFeedXml } from '../../src/shared/feedcheck';
import { DEFAULT_SETTINGS, type Episode, type Settings } from '../../src/shared/types';
import { buildFeed, hms } from '../../src/worker/rss';

const settings: Settings = { ...DEFAULT_SETTINGS, email: 'alex@example.com', artwork_id: '11111111-1111-1111-1111-111111111111' };
const ep = (o: Partial<Episode> = {}): Episode => ({
  id: 'e1', guid: 'guid-1', slug: 'first', title: 'First & Best <Episode>', subtitle: 'Sub', description: 'About "this" ]]> & that', show_notes: 'Notes https://example.com\n\nSecond para',
  episode_number: 1, season_number: 1, episode_type: 'full', status: 'published', publish_at: null, published_at: Date.UTC(2026, 0, 5, 9), explicit: 'default', website_url: '',
  audio_key: 'podcast/audio/22222222-2222-2222-2222-222222222222.mp3', audio_size: 12345678, audio_type: 'audio/mpeg', audio_duration: 3725, upload_id: 'u', artwork_id: null, transcript_key: null, created_at: 1, updated_at: 2, ...o,
});
const input = (episodes: Episode[], s = settings) => ({ settings: s, episodes, siteUrl: 'https://podcast.deeley.org', now: Date.UTC(2026, 1, 1), artworkUrl: (id?: string | null) => (id ? `https://podcast.deeley.org/artwork/${id}/feed.jpg` : 'https://podcast.deeley.org/artwork/placeholder.png'), audioUrl: (e: Episode) => `https://podcast.deeley.org/audio/${e.audio_key.split('/').pop()}` });

describe('buildFeed', () => {
  it('produces a feed that passes every check', async () => {
    const xml = await buildFeed(input([ep()]));
    const r = checkFeedXml(xml);
    expect(r.errors).toEqual([]); expect(r.ok).toBe(true); expect(r.episodes).toBe(1);
  });
  it('has the tags Apple and Spotify read', async () => {
    const xml = await buildFeed(input([ep()]));
    for (const t of ['<itunes:author>Alex Deeley', 'xmlns:podcast=', '<itunes:type>episodic', '<atom:link href="https://podcast.deeley.org/feed.xml" rel="self"', '<itunes:category text="Society &amp; Culture"', '<itunes:duration>01:02:05<', '<itunes:episode>1<', '<itunes:season>1<', '<itunes:episodeType>full', 'length="12345678"', 'type="audio/mpeg"', '<guid isPermaLink="false">guid-1</guid>', '<podcast:guid>0a8cb1e1-e4a4-52b5-a001-703f291dcda3<', '<itunes:email>alex@example.com<'])
      expect(xml).toContain(t);
  });
  it('escapes titles and keeps awkward descriptions well-formed', async () => {
    const xml = await buildFeed(input([ep()]));
    expect(xml).toContain('<title>First &amp; Best &lt;Episode&gt;</title>');
    expect(checkFeedXml(xml).ok).toBe(true);
  });
  it('lists newest first and never changes a guid', async () => {
    const xml = await buildFeed(input([ep({ id: 'a', guid: 'old', title: 'Old', published_at: 1_000_000_000_000 }), ep({ id: 'b', guid: 'new', title: 'New', published_at: 1_800_000_000_000 })]));
    expect(xml.indexOf('>new</guid')).toBeLessThan(xml.indexOf('>old</guid'));
    expect(await buildFeed(input([ep()]))).toBe(await buildFeed(input([ep()]))); // deterministic
  });
  it('inherits the show explicit setting and honours per-episode overrides', async () => {
    const a = await buildFeed(input([ep({ explicit: 'default' })], { ...settings, explicit: 'yes' }));
    expect(a.match(/<itunes:explicit>true</g)?.length).toBe(2);
    const b = await buildFeed(input([ep({ explicit: 'no' })], { ...settings, explicit: 'yes' }));
    expect(b).toContain('<itunes:explicit>false</itunes:explicit>\n<itunes:episodeType>');
  });
  it('uses the placeholder artwork until artwork is uploaded', async () => {
    expect(await buildFeed(input([], { ...settings, artwork_id: '' }))).toContain('href="https://podcast.deeley.org/artwork/placeholder.png"');
  });
  it('formats durations as HH:MM:SS', () => { expect(hms(59)).toBe('00:00:59'); expect(hms(3725)).toBe('01:02:05'); });
});

describe('checkFeedXml', () => {
  const good = () => buildFeed(input([ep()]));
  it('rejects XML that is not well-formed', () => expect(checkFeedXml('<rss><channel></rss>').errors[0]).toMatch(/well-formed/));
  it('flags a missing enclosure, an http audio URL, a zero length and a non-audio type', async () => {
    const xml = await good();
    expect(checkFeedXml(xml.replace(/<enclosure[^>]*>/, '')).errors.join()).toMatch(/no enclosure/);
    expect(checkFeedXml(xml.replace('url="https://', 'url="http://')).errors.join()).toMatch(/https/);
    expect(checkFeedXml(xml.replace('length="12345678"', 'length="0"')).errors.join()).toMatch(/length/);
    expect(checkFeedXml(xml.replace('type="audio/mpeg"', 'type="text/html"')).errors.join()).toMatch(/audio/);
  });
  it('flags duplicate guids and bad dates', async () => {
    const two = await buildFeed(input([ep({ id: 'a', guid: 'same' }), ep({ id: 'b', guid: 'same', title: 'B' })]));
    expect(checkFeedXml(two).errors.join()).toMatch(/repeats the guid/);
    expect(checkFeedXml((await good()).replace(/<pubDate>[^<]*<\/pubDate>\n<description>/, '<pubDate>yesterday-ish</pubDate>\n<description>')).errors.join()).toMatch(/pubDate/);
  });
  it('flags a made-up category and missing artwork', async () => {
    expect(checkFeedXml((await good()).replace('text="Arts"', 'text="Nonsense"')).errors.join()).toMatch(/category/i);
    expect(checkFeedXml((await good()).replace(/<itunes:image href="[^"]*"\/>\n<image>/, '<image>')).errors.join()).toMatch(/artwork/);
  });
  it('warns, but does not fail, when there is no contact email or no episodes', async () => {
    const r = checkFeedXml(await buildFeed(input([], { ...settings, email: '' })));
    expect(r.ok).toBe(true); expect(r.warnings.join()).toMatch(/email/); expect(r.warnings.join()).toMatch(/no episodes/);
  });
});
