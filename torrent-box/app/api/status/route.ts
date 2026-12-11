import { api } from '@/lib/http';
import { json } from '@/lib/errors';
import { getStatus } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = api(async ({ cfg, qbit }) => json(await getStatus(qbit, cfg)));
