export const slugify = (s: string): string =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'episode';

export const escapeXml = (s: string): string =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** CDATA that cannot be broken out of. */
export const cdata = (s: string): string => `<![CDATA[${s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`;

export const rfc2822 = (ms: number): string => new Date(ms).toUTCString();

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}
export function formatDurationWords(totalSeconds: number): string {
  const m = Math.round(totalSeconds / 60);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
export const formatBytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
export const formatDate = (ms: number): string => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export type RangeResult = { start: number; end: number } | 'invalid' | null;
/** A single `bytes=` range. null = serve everything, 'invalid' = 416. */
export function parseRange(header: string | null, size: number): RangeResult {
  if (!header) return null;
  const h = header.trim();
  if (!/^bytes=/i.test(h) || h.includes(',')) return null;
  const m = /^bytes=(\d*)-(\d*)$/i.exec(h);
  if (!m) return 'invalid';
  const [, a, b] = m;
  if (a === '' && b === '') return 'invalid';
  if (size === 0) return 'invalid';
  if (a === '') { const n = Number(b); return n === 0 ? 'invalid' : { start: Math.max(0, size - n), end: size - 1 }; }
  const start = Number(a), end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  return start >= size || start > end ? 'invalid' : { start, end };
}

/** Plain text to safe HTML: paragraphs, line breaks and clickable http(s) links. */
export function textToHtml(text: string): string {
  const paras = text.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/).filter(Boolean);
  const link = (s: string) => escapeHtml(s).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)'"\]])/g, (u) => `<a href="${u}" rel="noopener noreferrer">${u}</a>`);
  return paras.map((p) => `<p>${link(p).replace(/\n/g, '<br>')}</p>`).join('\n');
}
export const stripToText = (s: string, max = 300): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
};

export const isHttpUrl = (s: string): boolean => { try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; } };

export async function sha1Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function uuid5(name: string, namespace: string): Promise<string> {
  const ns = namespace.replace(/-/g, '').match(/../g)!.map((h) => parseInt(h, 16));
  const data = new Uint8Array([...ns, ...new TextEncoder().encode(name)]);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-1', data)).slice(0, 16);
  h[6] = (h[6]! & 0x0f) | 0x50; h[8] = (h[8]! & 0x3f) | 0x80;
  const x = [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
