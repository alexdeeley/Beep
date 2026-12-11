import { api } from '@/lib/http';
import { ApiError, json } from '@/lib/errors';
import { getDetail, requireTorrent } from '@/lib/service';
import { removeNotice } from '@/lib/notices';
import { log } from '@/lib/enforce';
import { isHash } from '@/lib/magnet';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type P = { hash: string };

export const GET = api<P>(async ({ cfg, qbit }, { hash }) => json(await getDetail(qbit, cfg, hash)));

/** Cancel or remove: always deletes the files too. Also dismisses a notice about a download the app removed on its own. */
export const DELETE = api<P>(async ({ cfg, qbit }, { hash }) => {
  if (!isHash(hash)) throw new ApiError(400, 'BAD_HASH', 'That is not a valid download id.');
  const t = await qbit.get(hash.toLowerCase());
  if (!t) {
    if (await removeNotice(cfg.dataDir, hash)) return json({ ok: true });
    throw new ApiError(404, 'NOT_FOUND', 'That download no longer exists.');
  }
  await requireTorrent(qbit, hash);
  await qbit.remove(t.hash);
  log('delete', { hash: t.hash, reason: 'user' });
  return json({ ok: true });
});
