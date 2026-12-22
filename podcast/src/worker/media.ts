import { parseRange } from '../shared/util';
import { bump } from './db';
import type { Env } from './env';

const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Length, Content-Range, Accept-Ranges' };

/** Streams an R2 object with proper HTTP byte-range support, so players can seek without downloading the file. */
export async function serveAudio(request: Request, env: Env, ctx: ExecutionContext, id: string): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response('Not found', { status: 404 });
  const key = `podcast/audio/${id}.mp3`;
  const head = await env.BUCKET.head(key);
  if (!head) return new Response('Not found', { status: 404 });
  const size = head.size;
  const base: Record<string, string> = { ...CORS, 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes', etag: head.httpEtag, 'cache-control': 'public, max-age=31536000, immutable', 'content-disposition': 'inline' };

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'access-control-allow-methods': 'GET, HEAD, OPTIONS', 'access-control-allow-headers': 'Range, If-None-Match, If-Range' } });
  const inm = request.headers.get('if-none-match');
  if (inm && inm === head.httpEtag) return new Response(null, { status: 304, headers: base });

  const range = request.headers.get('if-range') && request.headers.get('if-range') !== head.httpEtag ? null : parseRange(request.headers.get('range'), size);
  if (range === 'invalid') return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${size}` } });

  const counts = request.method === 'GET';
  if (range) {
    const length = range.end - range.start + 1;
    if (request.method === 'HEAD') return new Response(null, { status: 206, headers: { ...base, 'content-length': String(length), 'content-range': `bytes ${range.start}-${range.end}/${size}` } });
    const obj = await env.BUCKET.get(key, { range: { offset: range.start, length } });
    if (!obj || !('body' in obj)) return new Response('Not found', { status: 404 });
    if (counts) { bump(env, 'audio_request', id, ctx); if (range.start === 0) bump(env, 'audio_start', id, ctx); }
    return new Response(obj.body, { status: 206, headers: { ...base, 'content-length': String(length), 'content-range': `bytes ${range.start}-${range.end}/${size}` } });
  }
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers: { ...base, 'content-length': String(size) } });
  const obj = await env.BUCKET.get(key);
  if (!obj || !('body' in obj)) return new Response('Not found', { status: 404 });
  if (counts) { bump(env, 'audio_request', id, ctx); bump(env, 'audio_start', id, ctx); }
  return new Response(obj.body, { status: 200, headers: { ...base, 'content-length': String(size) } });
}

const ART_FILES = new Set(['feed.jpg', '600.jpg', '300.jpg', 'original']);

export async function serveArtwork(request: Request, env: Env, parts: string[]): Promise<Response | null> {
  if (parts.length !== 2 || !/^[0-9a-f-]{36}$/.test(parts[0]!) || !ART_FILES.has(parts[1]!)) return null;
  const obj = await env.BUCKET.get(`podcast/artwork/${parts[0]}/${parts[1]}`);
  if (!obj) return new Response('Not found', { status: 404 });
  const headers = new Headers({ 'content-type': obj.httpMetadata?.contentType ?? 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable', etag: obj.httpEtag, 'access-control-allow-origin': '*' });
  return new Response(request.method === 'HEAD' ? null : obj.body, { headers });
}
