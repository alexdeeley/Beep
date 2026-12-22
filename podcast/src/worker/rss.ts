import { escapeXml, cdata, rfc2822, textToHtml, stripToText, uuid5 } from '../shared/util';
import type { Episode, Settings } from '../shared/types';
import { pubDateOf } from './db';

export interface FeedInput {
  settings: Settings;
  episodes: Episode[];          // already filtered to live episodes
  siteUrl: string;
  now: number;
  /** Absolute URL for an artwork id (or the placeholder when empty). */
  artworkUrl: (artworkId: string | null | undefined) => string;
  audioUrl: (ep: Episode) => string;
}

const PODCAST_NS_UUID = 'ead4c236-bf58-58c6-a2c6-a6b28d128cb6'; // fixed namespace published by the Podcast Index

export const hms = (secs: number): string => {
  const s = Math.max(0, Math.round(secs));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};

const tag = (name: string, value: string | number | null | undefined): string => (value === null || value === undefined || value === '' ? '' : `<${name}>${escapeXml(String(value))}</${name}>`);

export async function buildFeed(i: FeedInput): Promise<string> {
  const { settings: s, siteUrl } = i;
  const feedUrl = `${siteUrl}/feed.xml`;
  const guid = await uuid5(feedUrl.replace(/^https?:\/\//, '').replace(/\/+$/, ''), PODCAST_NS_UUID);
  const show = s.explicit === 'yes' ? 'true' : 'false';
  const eps = [...i.episodes].sort((a, b) => pubDateOf(b) - pubDateOf(a));
  const cats = (c: string, sub: string) => c ? (sub ? `<itunes:category text="${escapeXml(c)}"><itunes:category text="${escapeXml(sub)}"/></itunes:category>` : `<itunes:category text="${escapeXml(c)}"/>`) : '';
  const img = i.artworkUrl(s.artwork_id);

  const items = eps.map((e) => {
    const link = `${siteUrl}/episodes/${e.slug}`;
    const explicit = e.explicit === 'default' ? show : e.explicit === 'yes' ? 'true' : 'false';
    const notesHtml = e.show_notes ? textToHtml(e.show_notes) : '';
    const summary = e.description || stripToText(e.show_notes, 4000);
    return [
      '<item>',
      tag('title', e.title),
      `<link>${escapeXml(e.website_url || link)}</link>`,
      `<guid isPermaLink="false">${escapeXml(e.guid)}</guid>`,
      tag('pubDate', rfc2822(pubDateOf(e))),
      `<description>${cdata(summary)}</description>`,
      `<content:encoded>${cdata(`${e.description ? textToHtml(e.description) : ''}${notesHtml}`)}</content:encoded>`,
      `<enclosure url="${escapeXml(i.audioUrl(e))}" length="${e.audio_size}" type="${escapeXml(e.audio_type || 'audio/mpeg')}"/>`,
      tag('itunes:title', e.title),
      e.subtitle ? tag('itunes:subtitle', e.subtitle) : '',
      `<itunes:summary>${cdata(summary)}</itunes:summary>`,
      tag('itunes:duration', e.audio_duration > 0 ? hms(e.audio_duration) : ''),
      tag('itunes:explicit', explicit),
      tag('itunes:episodeType', e.episode_type),
      e.episode_number !== null ? tag('itunes:episode', e.episode_number) : '',
      e.season_number !== null ? tag('itunes:season', e.season_number) : '',
      `<itunes:image href="${escapeXml(i.artworkUrl(e.artwork_id || s.default_episode_artwork_id || s.artwork_id))}"/>`,
      '</item>',
    ].filter(Boolean).join('\n');
  });

  const lastBuild = eps.length ? pubDateOf(eps[0]!) : i.now;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:podcast="https://podcastindex.org/namespace/1.0">',
    '<channel>',
    tag('title', s.title),
    `<link>${escapeXml(siteUrl)}</link>`,
    `<description>${cdata(s.description)}</description>`,
    tag('language', s.language),
    s.copyright ? tag('copyright', s.copyright) : '',
    tag('lastBuildDate', rfc2822(lastBuild)),
    '<generator>How To Be podcast platform</generator>',
    `<atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml"/>`,
    tag('itunes:author', s.author),
    `<itunes:summary>${cdata(s.description)}</itunes:summary>`,
    tag('itunes:type', 'episodic'),
    tag('itunes:explicit', show),
    `<itunes:image href="${escapeXml(img)}"/>`,
    `<image><url>${escapeXml(img)}</url><title>${escapeXml(s.title)}</title><link>${escapeXml(siteUrl)}</link></image>`,
    cats(s.category, s.subcategory),
    cats(s.category2, s.subcategory2),
    s.email ? `<itunes:owner><itunes:name>${escapeXml(s.author)}</itunes:name><itunes:email>${escapeXml(s.email)}</itunes:email></itunes:owner>` : `<itunes:owner><itunes:name>${escapeXml(s.author)}</itunes:name></itunes:owner>`,
    `<podcast:guid>${guid}</podcast:guid>`,
    ...items,
    '</channel>',
    '</rss>',
    '',
  ].filter((x) => x !== '').join('\n');
}
