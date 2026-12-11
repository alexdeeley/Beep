// Helpers for streaming files: Range parsing, Content-Disposition, content types.

import path from 'node:path';

export type RangeResult = { start: number; end: number } | 'invalid' | null;

/** Parses a single `bytes=` range. Returns null for "send everything" (no header, or a form we don't serve), 'invalid' for 416. */
export function parseRange(header: string | null, size: number): RangeResult {
  if (!header) return null;
  const h = header.trim();
  if (!/^bytes=/i.test(h)) return null;
  if (h.includes(',')) return null; // several ranges at once: just send the whole file
  const m = /^bytes=(\d*)-(\d*)$/i.exec(h);
  if (!m) return 'invalid';
  const [, a, b] = m;
  if (a === '' && b === '') return 'invalid';
  if (size === 0) return 'invalid';
  if (a === '') {
    const n = Number(b);
    if (n === 0) return 'invalid';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

export function contentDisposition(filename: string): string {
  const safe = filename.replace(/[\\/\0\r\n]/g, '_');
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/x-m4v', '.mkv': 'video/x-matroska', '.webm': 'video/webm', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf', '.epub': 'application/epub+zip', '.zip': 'application/zip', '.iso': 'application/x-iso9660-image',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8', '.srt': 'application/x-subrip', '.gz': 'application/gzip', '.xz': 'application/x-xz', '.tar': 'application/x-tar',
};
export const contentTypeFor = (name: string): string => TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream';

export function linkErrorPage(title: string, message: string, status: number): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>${title}</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#000;color:#fff;font:18px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:24px;text-align:center}h1{font-size:1.4rem;letter-spacing:.08em;text-transform:uppercase;margin:0 0 .5rem}p{margin:0;max-width:30ch}</style></head>
<body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' } });
}
