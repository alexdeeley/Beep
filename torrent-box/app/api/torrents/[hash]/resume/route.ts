import { api } from '@/lib/http';
import { json } from '@/lib/errors';
import { requireTorrent } from '@/lib/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = api<{ hash: string }>(async ({ qbit }, { hash }) => {
  const t = await requireTorrent(qbit, hash);
  await qbit.resume(t.hash);
  return json({ ok: true });
});
