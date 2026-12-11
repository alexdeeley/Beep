import { z } from 'zod';
import { api } from '@/lib/http';
import { ApiError, json } from '@/lib/errors';
import { requireTorrent } from '@/lib/service';
import { mapState } from '@/lib/qbittorrent';
import { signLink } from '@/lib/signing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const body = z.object({ fileIndex: z.number().int().min(0).optional(), zip: z.boolean().optional() });

export const POST = api<{ hash: string }>(async ({ cfg, qbit, request }, { hash }) => {
  const t = await requireTorrent(qbit, hash);
  if (mapState(t).state !== 'complete') throw new ApiError(409, 'NOT_READY', 'This download is not finished yet.');
  const parsed = body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) throw new ApiError(400, 'BAD_REQUEST', 'That request was not understood.');
  const files = await qbit.files(t.hash);
  let f: number | 'zip';
  if (parsed.data.zip) f = 'zip';
  else {
    const idx = parsed.data.fileIndex ?? (files.length === 1 ? files[0]!.index : undefined);
    if (idx === undefined || !files.some((x) => x.index === idx)) throw new ApiError(400, 'BAD_FILE', 'Choose which file to save.');
    f = idx;
  }
  const expiresAt = Date.now() + cfg.linkTtlMinutes * 60e3;
  const token = signLink(cfg.linkSecret, { h: t.hash, f, exp: Math.floor(expiresAt / 1000) });
  return json({ url: `${cfg.publicUrl}/dl/${token}`, expiresAt: new Date(expiresAt).toISOString() });
});
