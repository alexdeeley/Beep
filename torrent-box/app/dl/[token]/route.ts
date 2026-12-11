import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import archiver from 'archiver';
import { getConfig } from '@/lib/config';
import { getQbit } from '@/lib/http';
import { verifyLink } from '@/lib/signing';
import { mapState, QbitError } from '@/lib/qbittorrent';
import { PathError, resolveSafeFile } from '@/lib/storage';
import { contentDisposition, contentTypeFor, linkErrorPage, parseRange } from '@/lib/download';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BASE_HEADERS = {
  'cache-control': 'private, no-store',
  'x-robots-tag': 'noindex',
  'x-content-type-options': 'nosniff',
  'accept-ranges': 'bytes',
};

async function handle(request: Request, tokenParam: Promise<{ token: string }>, head: boolean): Promise<Response> {
  const { token } = await tokenParam;
  const cfg = getConfig();
  const v = verifyLink(cfg.linkSecret, token);
  if (!v.ok) {
    if (v.reason === 'expired') return linkErrorPage('Link expired', 'This link has expired. Open Torrent Box to get a new one.', 410);
    return linkErrorPage('Link not valid', 'This link is not valid. Open Torrent Box to get a new one.', 403);
  }
  const { h, f } = v.payload;
  const qbit = getQbit(cfg);
  let torrent, files;
  try {
    torrent = await qbit.get(h);
    if (torrent) files = await qbit.files(h);
  } catch (e) {
    if (e instanceof QbitError) return linkErrorPage('Try again', 'The download engine isn’t reachable right now. Try again in a moment.', 503);
    throw e;
  }
  if (!torrent || !files || mapState(torrent).state !== 'complete') {
    return linkErrorPage('Not available', 'This download has been removed or is not finished. Open Torrent Box to check.', 404);
  }

  try {
    if (f === 'zip') {
      const list = [];
      for (const file of files) list.push({ name: file.name, real: await resolveSafeFile(cfg.downloadsDir, torrent.save_path, file.name) });
      const headers = {
        ...BASE_HEADERS,
        'content-type': 'application/zip',
        'content-disposition': contentDisposition(`${torrent.name}.zip`),
        'accept-ranges': 'none',
      };
      if (head) return new Response(null, { status: 200, headers });
      const archive = archiver('zip', { store: true });
      archive.on('error', () => archive.destroy());
      for (const e of list) archive.file(e.real, { name: e.name });
      void archive.finalize();
      return new Response(Readable.toWeb(archive) as unknown as ReadableStream, { status: 200, headers });
    }

    const file = files.find((x) => x.index === f);
    if (!file) return linkErrorPage('Not available', 'That file is not in this download any more.', 404);
    const real = await resolveSafeFile(cfg.downloadsDir, torrent.save_path, file.name);
    const size = (await fs.promises.stat(real)).size;
    const range = parseRange(request.headers.get('range'), size);
    const baseHeaders = { ...BASE_HEADERS, 'content-type': contentTypeFor(file.name), 'content-disposition': contentDisposition(path.basename(file.name)) };
    if (range === 'invalid') {
      return new Response(null, { status: 416, headers: { ...baseHeaders, 'content-range': `bytes */${size}` } });
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : size - 1;
    const length = size === 0 ? 0 : end - start + 1;
    const headers: Record<string, string> = { ...baseHeaders, 'content-length': String(length) };
    if (range) headers['content-range'] = `bytes ${start}-${end}/${size}`;
    const status = range ? 206 : 200;
    if (head || length === 0) return new Response(null, { status, headers });
    const stream = Readable.toWeb(fs.createReadStream(real, { start, end })) as unknown as ReadableStream;
    return new Response(stream, { status, headers });
  } catch (e) {
    if (e instanceof PathError) return linkErrorPage('Not available', 'The file for this download could not be found on the server.', 404);
    throw e;
  }
}

export function GET(request: Request, ctx: { params: Promise<{ token: string }> }): Promise<Response> { return handle(request, ctx.params, false); }
export function HEAD(request: Request, ctx: { params: Promise<{ token: string }> }): Promise<Response> { return handle(request, ctx.params, true); }
