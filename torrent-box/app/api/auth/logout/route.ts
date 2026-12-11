import { api } from '@/lib/http';
import { json } from '@/lib/errors';
import { clearedSessionCookie } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = api(async ({ cfg }) => json({ ok: true }, { headers: { 'set-cookie': clearedSessionCookie(cfg) } }), { auth: false });
