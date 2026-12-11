import { z } from 'zod';
import { api } from '@/lib/http';
import { ApiError, json } from '@/lib/errors';
import { checkPassword, clientIp, loginLimiter } from '@/lib/auth';
import { createSessionToken, sessionCookie } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const body = z.object({ password: z.string().min(1).max(1024) });

export const POST = api(
  async ({ cfg, request }) => {
    const ip = clientIp(request, cfg.trustProxy);
    const wait = loginLimiter.retryAfter(ip);
    if (wait > 0) {
      const mins = Math.ceil(wait / 60);
      throw new ApiError(429, 'RATE_LIMITED', `Too many wrong passwords. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`, wait);
    }
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, 'BAD_REQUEST', 'Enter your password.');
    if (!(await checkPassword(cfg.passwordHash, parsed.data.password))) {
      loginLimiter.fail(ip);
      throw new ApiError(401, 'WRONG_PASSWORD', 'That password is not right.');
    }
    loginLimiter.succeed(ip);
    return json({ ok: true }, { headers: { 'set-cookie': sessionCookie(cfg, await createSessionToken(cfg)) } });
  },
  { auth: false },
);
