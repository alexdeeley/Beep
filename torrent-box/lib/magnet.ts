// Magnet link validation. Isomorphic: used by the browser for inline errors and by the server before anything is sent to the engine.

export type MagnetResult =
  | { ok: true; hash: string; name: string | null }
  | { ok: false; error: string };

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32ToHex(s: string): string | null {
  let bits = '';
  for (const ch of s.toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) return null;
    bits += i.toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i + 4 <= bits.length && hex.length < 40; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex.slice(0, 40);
}

/**
 * Accepts `magnet:?xt=urn:btih:<40 hex | 32 base32>` and `xt=urn:btmh:1220<64 hex>`.
 * Returns the hash as 40 lowercase hex characters (a v2 hash is truncated to 160 bits, which is how qBittorrent identifies v2-only torrents).
 */
export function parseMagnet(input: string): MagnetResult {
  const raw = (input ?? '').trim();
  if (!raw) return { ok: false, error: 'Paste a magnet link first.' };
  if (raw.length > 8192) return { ok: false, error: 'That link is too long to be a magnet link.' };
  if (!/^magnet:\?/i.test(raw)) return { ok: false, error: 'A magnet link starts with “magnet:?”. Check that you copied the whole thing.' };
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw.slice(raw.indexOf('?') + 1));
  } catch {
    return { ok: false, error: 'That magnet link looks damaged.' };
  }
  const xts = params.getAll('xt');
  if (!xts.length) return { ok: false, error: 'This magnet link has no content hash (it needs “xt=urn:btih:…”).' };
  let hash: string | null = null;
  for (const xt of xts) {
    const btih = /^urn:btih:([0-9a-zA-Z]+)$/i.exec(xt);
    if (btih) {
      const v = btih[1]!;
      if (/^[0-9a-fA-F]{40}$/.test(v)) { hash = v.toLowerCase(); break; }
      if (/^[A-Za-z2-7]{32}$/.test(v)) { hash = base32ToHex(v); if (hash) break; }
      continue;
    }
    const btmh = /^urn:btmh:1220([0-9a-fA-F]{64})$/i.exec(xt);
    if (btmh) { hash = btmh[1]!.slice(0, 40).toLowerCase(); break; }
  }
  if (!hash) return { ok: false, error: 'The hash in this magnet link is not valid. It should be 40 letters and numbers (or 32 for the short form).' };
  const dn = params.get('dn');
  return { ok: true, hash, name: dn ? dn.trim().slice(0, 300) || null : null };
}

/** qBittorrent hashes as the app accepts them in URLs: 40 hex (v1 / truncated v2) or 64 hex (v2). */
export const isHash = (s: string): boolean => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(s);
