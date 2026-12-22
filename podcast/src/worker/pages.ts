import { escapeHtml as h, escapeXml, formatDate, formatDurationWords, formatDuration, stripToText, textToHtml } from '../shared/util';
import type { Episode, Settings } from '../shared/types';
import { audioUrl, getSettings, listLive, liveBySlug, pubDateOf, siteUrl, LIVE_SQL, bump } from './db';
import type { Env } from './env';
import { artworkUrlFor } from './feed';

const PAGE_SIZE = 10;
const noStore = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60', 'x-content-type-options': 'nosniff' };

interface Meta { title: string; description: string; url: string; image: string; type?: 'website' | 'article'; jsonld?: unknown; noindex?: boolean }

function layout(env: Env, s: Settings, meta: Meta, body: string, opts: { banner?: string } = {}): string {
  const site = siteUrl(env);
  const subs = subscribeLinks(env, s);
  return `<!doctype html>
<html lang="${h(s.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${h(meta.title)}</title>
<meta name="description" content="${h(meta.description)}">
<link rel="canonical" href="${h(meta.url)}">
<link rel="alternate" type="application/rss+xml" title="${h(s.title)}" href="${site}/feed.xml">
<meta name="theme-color" content="#000000">
${meta.noindex ? '<meta name="robots" content="noindex,nofollow">' : ''}
<meta property="og:site_name" content="${h(s.title)}">
<meta property="og:type" content="${meta.type ?? 'website'}">
<meta property="og:title" content="${h(meta.title)}">
<meta property="og:description" content="${h(meta.description)}">
<meta property="og:url" content="${h(meta.url)}">
<meta property="og:image" content="${h(meta.image)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/static/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/static/site.css">
${meta.jsonld ? `<script type="application/ld+json">${JSON.stringify(meta.jsonld).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${opts.banner ? `<div class="banner" role="status">${opts.banner}</div>` : ''}
<header class="top"><div class="wrap">
<a class="mark" href="/">How <span>To</span> Be</a>
<nav class="main" aria-label="Main"><a href="/">Episodes</a><a href="/#subscribe">Subscribe</a><a href="/feed.xml">RSS</a></nav>
</div></header>
<main id="main" tabindex="-1">${body}</main>
<footer class="foot"><div class="wrap"><span>${h(s.copyright || '')}</span><span>${subs.map((l) => `<a href="${h(l.href)}">${h(l.label)}</a>`).join(' · ')}</span></div></footer>
<div class="bar" id="bar" hidden role="region" aria-label="Audio player"></div>
<script src="/static/player.js" defer></script>
</body></html>`;
}

function subscribeLinks(env: Env, s: Settings): { label: string; href: string; kind: string }[] {
  const out: { label: string; href: string; kind: string }[] = [];
  if (s.apple_url) out.push({ label: 'Apple Podcasts', href: s.apple_url, kind: 'apple' });
  if (s.spotify_url) out.push({ label: 'Spotify', href: s.spotify_url, kind: 'spotify' });
  out.push({ label: 'RSS feed', href: `${siteUrl(env)}/feed.xml`, kind: 'rss' });
  return out;
}

const subscribeRow = (env: Env, s: Settings) => `<div class="row" id="subscribe">${subscribeLinks(env, s).map((l, i) => `<a class="btn${i === 0 ? ' primary' : ''}" href="${h(l.href)}"${l.kind === 'rss' ? '' : ' rel="noopener"'}>${h(l.label)}</a>`).join('')}</div>`;

function playButton(env: Env, s: Settings, e: Episode, big = false): string {
  const art = artworkUrlFor(env)(e.artwork_id || s.default_episode_artwork_id || s.artwork_id, '600.jpg');
  return `<button class="btn primary" type="button" data-play data-idle="${big ? '▶ PLAY EPISODE' : '▶ PLAY'}" data-id="${h(e.audio_key.split('/').pop()!.replace('.mp3', ''))}" data-src="/audio/${h(e.audio_key.split('/').pop()!)}" data-title="${h(e.title)}" data-art="${h(art)}" data-url="/episodes/${h(e.slug)}" data-duration="${e.audio_duration}" data-artist="${h(s.author)}" data-album="${h(s.title)}" aria-pressed="false">${big ? '▶ PLAY EPISODE' : '▶ PLAY'}</button>`;
}

const artFor = (env: Env, s: Settings, e: Episode, size = '600.jpg') => artworkUrlFor(env)(e.artwork_id || s.default_episode_artwork_id || s.artwork_id, size);
const showArt = (env: Env, s: Settings, size: string) => artworkUrlFor(env)(s.artwork_id, size);
const epLabel = (e: Episode) => [e.season_number ? `S${e.season_number}` : '', e.episode_number !== null ? `Ep ${e.episode_number}` : e.episode_type !== 'full' ? e.episode_type : ''].filter(Boolean).join(' · ');
const summaryOf = (e: Episode) => stripToText(e.description || e.show_notes, 260);

function card(env: Env, s: Settings, e: Episode): string {
  return `<li><img class="art" src="${h(artFor(env, s, e, '300.jpg'))}" alt="" loading="lazy" width="128" height="128"><div>
<div class="num">${h(epLabel(e) || 'Episode')}</div>
<h3><a href="/episodes/${h(e.slug)}">${h(e.title)}</a></h3>
<p class="meta"><b>${formatDate(pubDateOf(e))}</b> · ${h(formatDurationWords(e.audio_duration))}</p>
<p>${h(summaryOf(e))}</p>
<div class="row">${playButton(env, s, e)}<a class="btn" href="/episodes/${h(e.slug)}">Full episode</a></div></div></li>`;
}

export async function homePage(env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const s = await getSettings(env);
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const page = Math.max(1, parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const first = page === 1 && !q;
  const { rows, total } = await listLive(env, { q, limit: PAGE_SIZE + (first ? 1 : 0), offset: first ? 0 : q ? (page - 1) * PAGE_SIZE : (page - 1) * PAGE_SIZE + 1 });
  const featured = first ? rows[0] : undefined;
  const list = first ? rows.slice(1) : rows;
  // On page 1 the newest episode is featured, so the archive starts at the second one; later pages skip it too.
  const pages = Math.max(1, Math.ceil(Math.max(0, total - (q ? 0 : 1)) / PAGE_SIZE));
  const qs = (p: number) => `/?${q ? `q=${encodeURIComponent(q)}&` : ''}page=${p}`;
  bump(env, 'page', '', ctx);
  const body = `
<div class="wrap">
<section class="hero" aria-labelledby="show">
<img class="art" src="${h(showArt(env, s, '600.jpg'))}" alt="Cover art for ${h(s.title)}" width="600" height="600">
<div><h1 class="show" id="show">How To Be<em>with ${h(s.author)}</em></h1>
<p class="lede">${h(s.description)}</p>
${subscribeRow(env, s)}</div></section>
${featured ? `<section aria-labelledby="latest"><p class="label" id="latest">Latest episode</p><div class="latest">
<img class="art" src="${h(artFor(env, s, featured, '600.jpg'))}" alt="" width="600" height="600"><div>
<div class="num">${h(epLabel(featured))}</div><h2 class="ep"><a href="/episodes/${h(featured.slug)}">${h(featured.title)}</a></h2>
<p class="meta"><b>${formatDate(pubDateOf(featured))}</b> · ${h(formatDurationWords(featured.audio_duration))}</p>
<p class="summary">${h(summaryOf(featured))}</p>
<div class="row">${playButton(env, s, featured, true)}<a class="btn" href="/episodes/${h(featured.slug)}">Full episode</a></div></div></div></section>` : ''}
<section aria-labelledby="all"><h2 class="sec" id="all">${q ? `Results for “${h(q)}”` : 'All episodes'}</h2>
<form class="search" role="search" action="/" method="get"><label class="label" for="q" style="width:100%;margin:0">Search episodes</label><input id="q" type="search" name="q" value="${h(q)}" placeholder="Search by title or description" autocomplete="off"><button class="btn" type="submit">Search</button>${q ? '<a class="btn" href="/">Clear</a>' : ''}</form>
${total === 0 ? `<div class="empty"><p>${q ? 'No episodes match that search.' : 'The first episode is on its way. Subscribe above and it will arrive the moment it is published.'}</p></div>` : list.length === 0 && first ? '' : `<ol class="list" aria-label="Episodes">${list.map((e) => card(env, s, e)).join('')}</ol>`}
${pages > 1 ? `<nav class="pager" aria-label="Pages">${page > 1 ? `<a class="btn" href="${qs(page - 1)}" rel="prev">← Newer</a>` : '<span></span>'}<span class="meta" style="align-self:center">Page ${page} of ${pages}</span>${page < pages ? `<a class="btn" href="${qs(page + 1)}" rel="next">Older →</a>` : '<span></span>'}</nav>` : ''}
</section></div>`;
  const noindex = !!q || page > 1;
  return new Response(layout(env, s, { title: s.title, description: s.description, url: `${siteUrl(env)}/`, image: artworkUrlFor(env)(s.artwork_id, '600.jpg'), noindex, jsonld: { '@context': 'https://schema.org', '@type': 'PodcastSeries', name: s.title, description: s.description, url: siteUrl(env), author: { '@type': 'Person', name: s.author }, webFeed: `${siteUrl(env)}/feed.xml` } }, body), { headers: noStore });
}

export async function episodePage(env: Env, slug: string, ctx: ExecutionContext, preview?: Episode): Promise<Response> {
  const s = await getSettings(env);
  const e = preview ?? (await liveBySlug(env, slug));
  if (!e) return notFound(env);
  if (!preview) bump(env, 'page', e.audio_key.split('/').pop()!.replace('.mp3', ''), ctx);
  const url = `${siteUrl(env)}/episodes/${e.slug}`;
  const audio = audioUrl(env, e);
  const body = `<div class="wrap"><a class="crumb" href="/">← All episodes</a>
<article class="ep-head" aria-labelledby="t"><img class="art" src="${h(artFor(env, s, e, '600.jpg'))}" alt="" width="600" height="600"><div>
<div class="num">${h(epLabel(e))}</div><h1 class="ep" id="t">${h(e.title)}</h1>
${e.subtitle ? `<p class="sub">${h(e.subtitle)}</p>` : ''}
<p class="meta"><b>${formatDate(pubDateOf(e))}</b> · ${h(formatDurationWords(e.audio_duration))} (${formatDuration(e.audio_duration)})</p>
<div class="row">${playButton(env, s, e, true)}<button class="btn" type="button" data-copy="${h(url)}" data-share="${h(e.title)}" data-idle="SHARE">SHARE</button><a class="btn" href="${h(audio)}" download>Download MP3</a></div></div></article>
<section class="notes" aria-label="About this episode">${e.description ? `<p class="summary" style="font-size:1.25rem">${h(e.description).replace(/\n/g, '<br>')}</p>` : ''}${e.show_notes ? `<h2>Show notes</h2>${textToHtml(e.show_notes)}` : ''}${e.website_url ? `<p><a class="btn" href="${h(e.website_url)}" rel="noopener">Episode link</a></p>` : ''}</section>
<section aria-labelledby="sub"><p class="label" id="sub">Subscribe</p>${subscribeRow(env, s)}</section></div>`;
  const html = layout(env, s, { title: `${e.title} · ${s.title}`, description: stripToText(e.description || e.show_notes, 200) || s.description, url, image: artFor(env, s, e, 'feed.jpg'), type: 'article', noindex: !!preview, jsonld: { '@context': 'https://schema.org', '@type': 'PodcastEpisode', name: e.title, description: stripToText(e.description || e.show_notes, 300), url, datePublished: new Date(pubDateOf(e)).toISOString(), duration: `PT${Math.floor(e.audio_duration / 3600)}H${Math.floor((e.audio_duration % 3600) / 60)}M${e.audio_duration % 60}S`, associatedMedia: { '@type': 'AudioObject', contentUrl: audio, encodingFormat: 'audio/mpeg' }, partOfSeries: { '@type': 'PodcastSeries', name: s.title, url: siteUrl(env) } } }, body, { banner: preview ? `Preview only. This episode is ${h(e.status)} and is not public.` : undefined });
  return new Response(html, { headers: preview ? { ...noStore, 'cache-control': 'no-store' } : noStore });
}

export async function notFound(env: Env): Promise<Response> {
  const s = await getSettings(env);
  return new Response(layout(env, s, { title: `Not found · ${s.title}`, description: 'That page does not exist.', url: siteUrl(env), image: `${siteUrl(env)}/artwork/placeholder-600.png`, noindex: true }, `<div class="wrap"><section><h1 class="show" style="font-size:3rem">Not found</h1><p class="lede">That page is not here. It may have been unpublished.</p><a class="btn primary" href="/">See all episodes</a></section></div>`), { status: 404, headers: { ...noStore, 'cache-control': 'no-store' } });
}

export async function sitemap(env: Env): Promise<Response> {
  const { rows } = await listLive(env, { limit: 5000, offset: 0 });
  const site = siteUrl(env);
  const urls = [`<url><loc>${escapeXml(site)}/</loc></url>`, ...rows.map((e) => `<url><loc>${escapeXml(`${site}/episodes/${e.slug}`)}</loc><lastmod>${new Date(e.updated_at).toISOString().slice(0, 10)}</lastmod></url>`)];
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}

export const robots = (env: Env) => new Response(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nAllow: /\n\nSitemap: ${siteUrl(env)}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
export { LIVE_SQL };
