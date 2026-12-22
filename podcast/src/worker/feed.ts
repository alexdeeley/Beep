import { sha1Hex } from '../shared/util';
import { checkFeedXml, type FeedReport } from '../shared/feedcheck';
import type { Episode } from '../shared/types';
import { audioUrl, feedVersion, getSettings, LIVE_SQL, siteUrl } from './db';
import type { Env } from './env';
import { buildFeed } from './rss';

export const artworkUrlFor = (env: Env) => (id: string | null | undefined, size = 'feed.jpg'): string => (id ? `${siteUrl(env)}/artwork/${id}/${size}` : `${siteUrl(env)}/artwork/${size === 'feed.jpg' ? 'placeholder.png' : 'placeholder-600.png'}`);

export async function liveEpisodes(env: Env): Promise<Episode[]> {
  return (await env.DB.prepare(`SELECT * FROM episodes WHERE ${LIVE_SQL}`).bind(Date.now()).all<Episode>()).results;
}

/** `extra` lets the publish step check "what would the feed look like if this episode were live". */
export async function renderFeed(env: Env, extra?: Episode): Promise<string> {
  const settings = await getSettings(env);
  let episodes = await liveEpisodes(env);
  if (extra) episodes = [...episodes.filter((e) => e.id !== extra.id), extra];
  return buildFeed({ settings, episodes, siteUrl: siteUrl(env), now: Date.now(), artworkUrl: artworkUrlFor(env), audioUrl: (e) => audioUrl(env, e) });
}

export async function checkLiveFeed(env: Env, extra?: Episode): Promise<{ xml: string; report: FeedReport }> {
  const xml = await renderFeed(env, extra);
  return { xml, report: checkFeedXml(xml) };
}

const HEADERS = { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=60', 'access-control-allow-origin': '*' };

export async function serveFeed(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const version = await feedVersion(env);
  const cacheKey = new Request(`${siteUrl(env)}/__feedcache/${version}`);
  const cache = (globalThis as unknown as { caches: { default: Cache } }).caches?.default;
  let xml: string | undefined, etag = '';
  const hit = cache ? await cache.match(cacheKey).catch(() => undefined) : undefined;
  if (hit) { xml = await hit.text(); etag = hit.headers.get('etag') ?? ''; }
  if (!xml) {
    xml = await renderFeed(env);
    etag = `"${(await sha1Hex(xml)).slice(0, 24)}"`;
    if (cache) ctx.waitUntil(cache.put(cacheKey, new Response(xml, { headers: { ...HEADERS, etag, 'cache-control': 'public, max-age=86400' } })).catch(() => undefined));
  }
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { ...HEADERS, etag } });
  return new Response(request.method === 'HEAD' ? null : xml, { headers: { ...HEADERS, etag } });
}
