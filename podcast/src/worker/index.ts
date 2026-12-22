import { AuthError, requireAdmin } from './auth';
import { handleAdminApi } from './admin';
import { runScheduled } from './cron';
import { episodeById } from './db';
import type { Env } from './env';
import { serveFeed } from './feed';
import { serveArtwork, serveAudio } from './media';
import { episodePage, homePage, notFound, robots, sitemap } from './pages';
import { bump } from './db';

const SECURITY = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'strict-transport-security': 'max-age=31536000' };
const withSecurity = (r: Response): Response => { const h = new Headers(r.headers); for (const [k, v] of Object.entries(SECURITY)) if (!h.has(k)) h.set(k, v); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); };

const authPage = (e: AuthError) => new Response(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Admin locked</title><body style="background:#000;color:#fff;font:20px/1.5 system-ui;padding:2rem;max-width:40rem;margin:auto"><h1>Admin is locked</h1><p>${e.message}</p>`, { status: e.status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const m = request.method;
  if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS' && !path.startsWith('/api/admin/')) return new Response('Method not allowed', { status: 405 });

  if (path.startsWith('/api/admin/')) return handleAdminApi(request, env, ctx, path.slice('/api/admin/'.length).split('/').filter(Boolean));

  if (path === '/admin' || path.startsWith('/admin/')) {
    try { await requireAdmin(request, env); } catch (e) { if (e instanceof AuthError) return authPage(e); throw e; }
    const pv = path.match(/^\/admin\/preview\/([0-9a-f-]{36})$/);
    if (pv) { const ep = await episodeById(env, pv[1]!); return ep ? episodePage(env, ep.slug, ctx, ep) : notFound(env); }
    const file = path === '/admin' || path === '/admin/' ? '/admin/index.html' : path;
    const res = await env.ASSETS.fetch(new Request(new URL(file, url), { method: 'GET', headers: request.headers }));
    const h = new Headers(res.headers); h.set('cache-control', file.endsWith('.html') ? 'no-store' : 'private, max-age=3600');
    return new Response(res.body, { status: res.status, headers: h });
  }

  if (path === '/feed.xml') { bump(env, 'feed', '', ctx); return serveFeed(request, env, ctx); }
  if (path === '/' ) return homePage(env, url, ctx);
  if (path.startsWith('/episodes/')) return episodePage(env, decodeURIComponent(path.slice(10)).replace(/\/$/, ''), ctx);
  if (path.startsWith('/audio/') && path.endsWith('.mp3')) return serveAudio(request, env, ctx, path.slice(7, -4));
  if (path.startsWith('/artwork/')) {
    const parts = path.slice(9).split('/');
    const r = await serveArtwork(request, env, parts);
    if (r) return r;
  }
  if (path === '/sitemap.xml') return sitemap(env);
  if (path === '/robots.txt') return robots(env);
  if (path.startsWith('/static/') || path.startsWith('/artwork/')) {
    const res = await env.ASSETS.fetch(request);
    if (res.status === 200) { const h = new Headers(res.headers); h.set('cache-control', 'public, max-age=3600'); return new Response(res.body, { status: 200, headers: h }); }
  }
  return notFound(env);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try { return withSecurity(await route(request, env, ctx)); }
    catch (e) { console.error('unhandled', e); return withSecurity(new Response('Something went wrong.', { status: 500 })); }
  },
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduled(event, env));
  },
};
