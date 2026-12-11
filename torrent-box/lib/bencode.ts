import { createHash } from 'node:crypto';

// A strict, small bencode reader, just enough to validate an uploaded .torrent and compute its info-hash.

export type BValue = Buffer | number | BValue[] | { [key: string]: BValue };
const MAX_DEPTH = 32;

export class BencodeError extends Error {}

function parse(buf: Buffer, pos: number, depth: number, onTopInfo?: (start: number, end: number) => void): [BValue, number] {
  if (depth > MAX_DEPTH) throw new BencodeError('too deeply nested');
  const c = buf[pos];
  if (c === undefined) throw new BencodeError('unexpected end');
  if (c === 0x69 /* i */) {
    const end = buf.indexOf(0x65, pos + 1);
    if (end < 0) throw new BencodeError('unterminated integer');
    const s = buf.toString('latin1', pos + 1, end);
    if (!/^-?\d+$/.test(s)) throw new BencodeError('bad integer');
    return [Number(s), end + 1];
  }
  if (c === 0x6c /* l */) {
    const out: BValue[] = [];
    let p = pos + 1;
    while (buf[p] !== 0x65) {
      if (p >= buf.length) throw new BencodeError('unterminated list');
      const [v, np] = parse(buf, p, depth + 1);
      out.push(v);
      p = np;
    }
    return [out, p + 1];
  }
  if (c === 0x64 /* d */) {
    const out: { [key: string]: BValue } = Object.create(null);
    let p = pos + 1;
    while (buf[p] !== 0x65) {
      if (p >= buf.length) throw new BencodeError('unterminated dictionary');
      const [k, kp] = parse(buf, p, depth + 1);
      if (!Buffer.isBuffer(k)) throw new BencodeError('dictionary key is not a string');
      const key = k.toString('utf8');
      const valueStart = kp;
      const [v, vp] = parse(buf, kp, depth + 1);
      if (onTopInfo && key === 'info') onTopInfo(valueStart, vp);
      out[key] = v;
      p = vp;
    }
    return [out, p + 1];
  }
  if (c >= 0x30 && c <= 0x39) {
    const colon = buf.indexOf(0x3a, pos);
    if (colon < 0) throw new BencodeError('bad string length');
    const lenStr = buf.toString('latin1', pos, colon);
    if (!/^\d+$/.test(lenStr)) throw new BencodeError('bad string length');
    const len = Number(lenStr);
    const start = colon + 1;
    if (start + len > buf.length) throw new BencodeError('string runs past the end');
    return [buf.subarray(start, start + len), start + len];
  }
  throw new BencodeError('unexpected byte');
}

export type ParsedTorrent = { name: string; hash: string; sizeBytes: number; fileCount: number };

const isDict = (v: BValue | undefined): v is { [key: string]: BValue } => !!v && typeof v === 'object' && !Array.isArray(v) && !Buffer.isBuffer(v);

function sumTree(node: BValue, acc: { size: number; files: number }, depth = 0): void {
  if (!isDict(node) || depth > MAX_DEPTH) return;
  const leaf = node[''];
  if (isDict(leaf) && typeof leaf.length === 'number') {
    acc.size += leaf.length;
    acc.files += 1;
    return;
  }
  for (const v of Object.values(node)) sumTree(v, acc, depth + 1);
}

/** Validates a .torrent file and returns its name, qBittorrent-style hash and total size. Throws BencodeError if it is not one. */
export function parseTorrentFile(buf: Buffer): ParsedTorrent {
  let infoSpan: [number, number] | null = null;
  let root: BValue;
  try {
    [root] = parse(buf, 0, 0, (s, e) => { infoSpan = [s, e]; });
  } catch (e) {
    throw new BencodeError(e instanceof Error ? e.message : 'not valid bencode');
  }
  if (!isDict(root) || !isDict(root.info) || !infoSpan) throw new BencodeError('no info dictionary');
  const info = root.info;
  const nameBuf = info['name.utf-8'] ?? info.name;
  const name = Buffer.isBuffer(nameBuf) ? nameBuf.toString('utf8') : '';
  const span = infoSpan as [number, number];
  const raw = buf.subarray(span[0], span[1]);
  const hasV1 = Buffer.isBuffer(info.pieces);
  const isV2 = info['meta version'] === 2 && isDict(info['file tree']);
  if (!hasV1 && !isV2) throw new BencodeError('no piece data');
  const hash = hasV1 ? createHash('sha1').update(raw).digest('hex') : createHash('sha256').update(raw).digest('hex').slice(0, 40);
  let size = 0;
  let fileCount = 0;
  if (typeof info.length === 'number') { size = info.length; fileCount = 1; }
  else if (Array.isArray(info.files)) {
    for (const f of info.files) { if (isDict(f) && typeof f.length === 'number') { size += f.length; fileCount += 1; } }
  } else if (isV2) {
    const acc = { size: 0, files: 0 };
    sumTree(info['file tree'] as BValue, acc);
    size = acc.size; fileCount = acc.files;
  }
  if (!fileCount) throw new BencodeError('no files');
  return { name: name || 'Unnamed torrent', hash, sizeBytes: size, fileCount };
}

/** Test helper and fixture builder: bencode a JS value. */
export function encode(v: BValue | string): Buffer {
  if (typeof v === 'number') return Buffer.from(`i${Math.trunc(v)}e`);
  if (typeof v === 'string') { const b = Buffer.from(v, 'utf8'); return Buffer.concat([Buffer.from(`${b.length}:`), b]); }
  if (Buffer.isBuffer(v)) return Buffer.concat([Buffer.from(`${v.length}:`), v]);
  if (Array.isArray(v)) return Buffer.concat([Buffer.from('l'), ...v.map((x) => encode(x)), Buffer.from('e')]);
  const keys = Object.keys(v).sort();
  return Buffer.concat([Buffer.from('d'), ...keys.flatMap((k) => [encode(k), encode((v as { [k: string]: BValue })[k]!)]), Buffer.from('e')]);
}
