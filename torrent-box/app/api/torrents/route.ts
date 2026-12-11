import { z } from 'zod';
import { api } from '@/lib/http';
import { ApiError, json } from '@/lib/errors';
import { listDownloads } from '@/lib/service';
import { parseMagnet } from '@/lib/magnet';
import { BencodeError, parseTorrentFile } from '@/lib/bencode';
import { checkCanAdd, diskStats } from '@/lib/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const jsonBody = z.object({ magnet: z.string().min(1).max(8192) });

export const GET = api(async ({ cfg, qbit }) => json(await listDownloads(qbit, cfg)));

export const POST = api(async ({ cfg, qbit, request }) => {
  const type = request.headers.get('content-type') ?? '';
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_FILE_BYTES + 64 * 1024) throw new ApiError(413, 'TOO_LARGE', 'That file is too big to be a .torrent file (the limit is 10 MB).');

  let hash: string;
  let name: string | null;
  let sizeBytes: number | null = null;
  let file: Buffer | null = null;
  let magnet: string | null = null;
  let filename = 'upload.torrent';

  if (type.includes('multipart/form-data')) {
    const form = await request.formData().catch(() => null);
    const f = form?.get('file');
    if (!(f instanceof File)) throw new ApiError(400, 'NO_FILE', 'Choose a .torrent file first.');
    if (f.size === 0) throw new ApiError(400, 'BAD_TORRENT', 'That file is empty.');
    if (f.size > MAX_FILE_BYTES) throw new ApiError(413, 'TOO_LARGE', 'That file is too big to be a .torrent file (the limit is 10 MB).');
    file = Buffer.from(await f.arrayBuffer());
    filename = f.name || filename;
    try {
      const t = parseTorrentFile(file);
      hash = t.hash; name = t.name; sizeBytes = t.sizeBytes;
    } catch (e) {
      throw new ApiError(400, 'BAD_TORRENT', e instanceof BencodeError ? 'That isn’t a valid .torrent file.' : 'That file could not be read.');
    }
  } else {
    const parsed = jsonBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, 'BAD_REQUEST', 'Paste a magnet link or choose a .torrent file.');
    const m = parseMagnet(parsed.data.magnet);
    if (!m.ok) throw new ApiError(400, 'BAD_MAGNET', m.error);
    hash = m.hash; name = m.name; magnet = parsed.data.magnet.trim();
  }

  const existing = await qbit.list(); // also proves the engine is reachable
  if (existing.some((t) => t.hash.toLowerCase().startsWith(hash.slice(0, 40)))) throw new ApiError(409, 'ALREADY_ADDED', 'That one is already in your list.');
  const committed = existing.reduce((n, t) => n + (t.size > 0 ? t.size : (t.total_size ?? 0)), 0);
  const disk = await diskStats(cfg.downloadsDir).catch(() => null);
  if (!disk) throw new ApiError(500, 'NO_DISK', 'The downloads folder is not available on the server.');
  const verdict = checkCanAdd({ sizeBytes, freeBytes: disk.freeBytes, minFreeBytes: cfg.minFreeBytes, committedBytes: committed, quotaBytes: cfg.quotaBytes, maxTorrentBytes: cfg.maxTorrentBytes });
  if (!verdict.ok) throw new ApiError(413, verdict.code, verdict.message);

  await qbit.ensureCategory(cfg.managedDir);
  if (file) await qbit.addFile(file, filename, cfg.managedDir);
  else await qbit.addMagnet(magnet!, cfg.managedDir);
  return json({ hash, name }, { status: 201 });
});
