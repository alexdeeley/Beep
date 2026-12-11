import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type LinkPayload = {
  h: string; // torrent hash
  f: number | 'zip'; // file index, or the whole torrent as a zip
  exp: number; // unix seconds
  n: string; // random nonce
};

const b64u = (b: Buffer) => b.toString('base64url');

function mac(secret: Buffer, payloadPart: string): Buffer {
  return createHmac('sha256', secret).update(payloadPart).digest();
}

export function signLink(secret: Buffer, payload: Omit<LinkPayload, 'n'>): string {
  const full: LinkPayload = { ...payload, n: randomBytes(8).toString('base64url') };
  const part = b64u(Buffer.from(JSON.stringify(full), 'utf8'));
  return `${part}.${b64u(mac(secret, part))}`;
}

export type VerifyResult = { ok: true; payload: LinkPayload } | { ok: false; reason: 'malformed' | 'bad-signature' | 'expired' };

/** Constant-time signature check, then expiry. `nowMs` is injectable for tests. */
export function verifyLink(secret: Buffer, token: string, nowMs = Date.now()): VerifyResult {
  if (typeof token !== 'string' || token.length > 2048) return { ok: false, reason: 'malformed' };
  const dot = token.indexOf('.');
  if (dot < 1 || dot === token.length - 1 || token.indexOf('.', dot + 1) !== -1) return { ok: false, reason: 'malformed' };
  const part = token.slice(0, dot);
  const sig = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = mac(secret, part);
  if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) return { ok: false, reason: 'bad-signature' };
  let payload: LinkPayload;
  try {
    payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as LinkPayload;
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  if (!payload || typeof payload.h !== 'string' || typeof payload.exp !== 'number' || !(payload.f === 'zip' || Number.isInteger(payload.f))) {
    return { ok: false, reason: 'malformed' };
  }
  if (payload.exp * 1000 <= nowMs) return { ok: false, reason: 'expired' };
  return { ok: true, payload };
}
