import { verify as argonVerify } from '@node-rs/argon2';

// ---- password --------------------------------------------------------------------
export async function checkPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argonVerify(hash, password);
  } catch {
    return false;
  }
}

// ---- login rate limiting: 5 failures per IP per 15 minutes ------------------------
export const MAX_FAILURES = 5;
export const WINDOW_MS = 15 * 60e3;

export class LoginLimiter {
  private fails = new Map<string, number[]>();
  constructor(private readonly max = MAX_FAILURES, private readonly windowMs = WINDOW_MS) {}

  /** Seconds the caller must wait, or 0 if they may try. */
  retryAfter(ip: string, now = Date.now()): number {
    const recent = (this.fails.get(ip) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length) this.fails.set(ip, recent); else this.fails.delete(ip);
    if (recent.length < this.max) return 0;
    return Math.max(1, Math.ceil((recent[0]! + this.windowMs - now) / 1000));
  }
  fail(ip: string, now = Date.now()): void {
    const recent = (this.fails.get(ip) ?? []).filter((t) => now - t < this.windowMs);
    recent.push(now);
    this.fails.set(ip, recent);
    if (this.fails.size > 5000) for (const k of this.fails.keys()) { this.fails.delete(k); if (this.fails.size < 4000) break; }
  }
  succeed(ip: string): void { this.fails.delete(ip); }
  reset(): void { this.fails.clear(); }
}

export const loginLimiter = new LoginLimiter();

/** Caddy is the only thing that can reach the app, and it sets X-Forwarded-For. Take the right-most entry (the one Caddy added). */
export function clientIp(request: Request, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = request.headers.get('x-forwarded-for');
    if (xff) {
      const last = xff.split(',').map((s) => s.trim()).filter(Boolean).pop();
      if (last) return last;
    }
  }
  return 'direct';
}
