import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { categoryProblem } from './categories';

// Checks a finished feed against what Apple Podcasts and Spotify ask for. It works on the XML text alone, so the same
// code checks the feed the Worker builds and (through scripts/validate-feed.mjs) any feed URL.

export interface FeedReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  episodes: number;
  enclosures: { url: string; length: number; type: string; guid: string }[];
}

// Plain http is only tolerated for a local test server; the real feed must be https.
const secure = (u: string): boolean => /^https:\/\//.test(u) || /^http:\/\/(127\.0\.0\.1|localhost)([:/]|$)/.test(u);
const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const text = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'object' ? String((v as Record<string, unknown>)['#text'] ?? '') : String(v)).trim();

export function checkFeedXml(xml: string): FeedReport {
  const errors: string[] = [], warnings: string[] = [];
  const rep: FeedReport = { ok: false, errors, warnings, episodes: 0, enclosures: [] };
  const valid = XMLValidator.validate(xml);
  if (valid !== true) { errors.push(`The feed is not well-formed XML: ${valid.err.msg} (line ${valid.err.line}).`); return rep; }
  const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text', parseTagValue: false, isArray: (n) => n === 'item' || n === 'itunes:category' }).parse(xml);
  const ch = doc?.rss?.channel;
  if (!ch) { errors.push('No <rss><channel> element found.'); return rep; }
  if (doc.rss['@version'] !== '2.0') errors.push('The <rss> element must have version="2.0".');
  if (!doc.rss['@xmlns:itunes']) errors.push('The iTunes namespace (xmlns:itunes) is missing.');

  for (const [k, label] of [['title', 'title'], ['description', 'description'], ['language', 'language'], ['link', 'link']] as const) if (!text(ch[k])) errors.push(`The show has no ${label}.`);
  if (!text(ch['itunes:author'])) warnings.push('Add an author name (itunes:author).');
  const owner = ch['itunes:owner'];
  if (!text(owner?.['itunes:email'])) warnings.push('No contact email set. Apple Podcasts and Spotify use it to verify that you own the show.');
  const img = ch['itunes:image']?.['@href'];
  if (!img) errors.push('The show has no artwork (itunes:image).'); else if (!secure(String(img))) errors.push('Show artwork must be an https:// URL.');
  const cats = arr(ch['itunes:category']);
  if (!cats.length) errors.push('Choose a primary category.');
  for (const c of cats) { const sub = arr<{ '@text': string }>(c['itunes:category'])[0]?.['@text'] ?? ''; const p = categoryProblem(c['@text'], sub); if (p) errors.push(p); }
  if (!text(ch['itunes:explicit'])) warnings.push('Say whether the show is explicit (itunes:explicit).');
  if (!ch['atom:link'] || (ch['atom:link']['@rel'] ?? '') !== 'self') warnings.push('The feed has no atom:link rel="self".');

  const items = arr<Record<string, any>>(ch.item);
  rep.episodes = items.length;
  if (!items.length) warnings.push('The feed has no episodes yet. Apple Podcasts and Spotify want at least one before you submit it.');
  const guids = new Set<string>();
  items.forEach((it, n) => {
    const t = text(it.title) || `item ${n + 1}`;
    const at = `Episode "${t}"`;
    if (!text(it.title)) errors.push(`Episode ${n + 1} has no title.`);
    const g = text(it.guid);
    if (!g) errors.push(`${at} has no guid.`); else if (guids.has(g)) errors.push(`${at} repeats the guid ${g}.`); else guids.add(g);
    if (!text(it.pubDate) || Number.isNaN(Date.parse(text(it.pubDate)))) errors.push(`${at} has a missing or invalid pubDate.`);
    if (!text(it.description) && !text(it['itunes:summary'])) errors.push(`${at} has no description.`);
    const enc = it.enclosure;
    const url = String(enc?.['@url'] ?? ''), len = Number(enc?.['@length'] ?? 0), type = String(enc?.['@type'] ?? '');
    if (!enc) errors.push(`${at} has no enclosure (the audio file).`);
    else {
      if (!secure(url)) errors.push(`${at}: the audio URL must start with https://.`);
      if (!(len > 0)) errors.push(`${at}: the audio file length is missing or zero.`);
      if (!/^audio\//.test(type)) errors.push(`${at}: the audio type must be an audio/* MIME type (found "${type}").`);
      rep.enclosures.push({ url, length: len, type, guid: g });
    }
    const dur = text(it['itunes:duration']);
    if (!dur) warnings.push(`${at} has no duration.`); else if (!/^(\d+:)?\d{1,2}:\d{2}$|^\d+$/.test(dur)) errors.push(`${at}: duration "${dur}" is not valid.`);
    if (it['itunes:image'] && !secure(String(it['itunes:image']['@href'] ?? ''))) errors.push(`${at}: episode artwork must be an https:// URL.`);
    const type2 = text(it['itunes:episodeType']); if (type2 && !['full', 'trailer', 'bonus'].includes(type2)) errors.push(`${at}: episodeType must be full, trailer or bonus.`);
  });
  rep.ok = errors.length === 0;
  return rep;
}
