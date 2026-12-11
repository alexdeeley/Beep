import { createHash } from 'node:crypto';
import { EncryptJWT, jwtDecrypt } from 'jose';
import type { Config } from './config';

export const SESSION_COOKIE = 'tb_session';

// ---- sessions: an encrypted cookie holding only { v: 1, iat } --------------------
const key = (cfg: Pick<Config, 'sessionSecret'>) => createHash('sha256').update(cfg.sessionSecret).update('torrent-box-session').digest();

export async function createSessionToken(cfg: Pick<Config, 'sessionSecret' | 'sessionDays'>, nowMs = Date.now()): Promise<string> {
  return new EncryptJWT({ v: 1 })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt(Math.floor(nowMs / 1000))
    .setExpirationTime(Math.floor(nowMs / 1000) + cfg.sessionDays * 86400)
    .encrypt(key(cfg));
}

export async function verifySessionToken(cfg: Pick<Config, 'sessionSecret'>, token: string | undefined | null, nowMs = Date.now()): Promise<boolean> {
  if (!token) return false;
  try {
    const { payload } = await jwtDecrypt(token, key(cfg), { currentDate: new Date(nowMs), keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'] });
    return payload.v === 1;
  } catch {
    return false;
  }
}

export function readCookie(header: string | null | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export function sessionCookie(cfg: Pick<Config, 'secureCookies' | 'sessionDays'>, token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${cfg.sessionDays * 86400}${cfg.secureCookies ? '; Secure' : ''}`;
}
export function clearedSessionCookie(cfg: Pick<Config, 'secureCookies'>): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${cfg.secureCookies ? '; Secure' : ''}`;
}

export async function isAuthenticated(cfg: Pick<Config, 'sessionSecret'>, request: Request): Promise<boolean> {
  return verifySessionToken(cfg, readCookie(request.headers.get('cookie'), SESSION_COOKIE));
}

