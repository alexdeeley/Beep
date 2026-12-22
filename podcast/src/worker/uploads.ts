import type { Env } from './env';
import { inspectMp3 } from './mp3';

// Large MP3s go to R2 as a multipart upload in 8 MiB parts, one small request per part. The browser can resume after a
// dropped connection: it asks which parts the server already has and sends only the rest.

export const PART_SIZE = 8 * 1024 * 1024;
export const MAX_FILE = 500 * 1024 * 1024;

interface UploadRow { id: string; r2_upload_id: string; key: string; filename: string; content_type: string; size: number; part_size: number; total_parts: number; status: string; duration: number | null; created_at: number; completed_at: number | null }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const fail = (status: number, error: string) => json({ error }, status);
const row = (env: Env, id: string) => env.DB.prepare('SELECT * FROM uploads WHERE id=?').bind(id).first<UploadRow>();
const partsOf = async (env: Env, id: string) => (await env.DB.prepare('SELECT n, etag, size FROM upload_parts WHERE upload_id=? ORDER BY n').bind(id).all<{ n: number; etag: string; size: number }>()).results;

export async function createUpload(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { filename?: string; size?: number; contentType?: string } | null;
  const filename = String(body?.filename ?? '').slice(0, 200), size = Number(body?.size);
  if (!filename || !Number.isFinite(size) || size <= 0) return fail(400, 'Choose an MP3 file first.');
  if (!/\.mp3$/i.test(filename) && body?.contentType !== 'audio/mpeg') return fail(415, 'Only MP3 files can be uploaded. Export your episode as an MP3 and try again.');
  if (size > MAX_FILE) return fail(413, `That file is larger than the ${MAX_FILE / 1048576} MB limit.`);
  const id = crypto.randomUUID(), key = `podcast/audio/${id}.mp3`;
  const mp = await env.BUCKET.createMultipartUpload(key, { httpMetadata: { contentType: 'audio/mpeg' } });
  const total = Math.max(1, Math.ceil(size / PART_SIZE));
  await env.DB.prepare('INSERT INTO uploads(id,r2_upload_id,key,filename,content_type,size,part_size,total_parts,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id, mp.uploadId, key, filename, 'audio/mpeg', size, PART_SIZE, total, 'uploading', Date.now()).run();
  return json({ id, partSize: PART_SIZE, totalParts: total, parts: [] }, 201);
}

export async function uploadStatus(env: Env, id: string): Promise<Response> {
  const u = await row(env, id);
  if (!u) return fail(404, 'Upload not found.');
  return json({ id, status: u.status, size: u.size, partSize: u.part_size, totalParts: u.total_parts, filename: u.filename, duration: u.duration, parts: (await partsOf(env, id)).map((p) => p.n) });
}

export async function putPart(request: Request, env: Env, id: string, n: number): Promise<Response> {
  const u = await row(env, id);
  if (!u) return fail(404, 'Upload not found.');
  if (u.status !== 'uploading') return fail(409, 'This upload has already been finished or cancelled.');
  if (!Number.isInteger(n) || n < 1 || n > u.total_parts) return fail(400, 'Bad part number.');
  const expected = n < u.total_parts ? u.part_size : u.size - u.part_size * (u.total_parts - 1);
  const data = await request.arrayBuffer();
  if (data.byteLength !== expected) return fail(400, `Part ${n} should be ${expected} bytes but ${data.byteLength} arrived. Try again.`);
  const mp = env.BUCKET.resumeMultipartUpload(u.key, u.r2_upload_id);
  const part = await mp.uploadPart(n, data);
  await env.DB.prepare('INSERT INTO upload_parts(upload_id,n,etag,size) VALUES(?,?,?,?) ON CONFLICT(upload_id,n) DO UPDATE SET etag=excluded.etag, size=excluded.size').bind(id, n, part.etag, data.byteLength).run();
  return json({ ok: true, part: n });
}

export async function completeUpload(env: Env, id: string): Promise<Response> {
  const u = await row(env, id);
  if (!u) return fail(404, 'Upload not found.');
  if (u.status === 'complete') return json({ id, duration: u.duration, size: u.size, filename: u.filename });
  if (u.status !== 'uploading') return fail(409, 'This upload was cancelled.');
  const have = await partsOf(env, id);
  const missing: number[] = [];
  for (let n = 1; n <= u.total_parts; n++) if (!have.find((p) => p.n === n)) missing.push(n);
  if (missing.length) return json({ error: `${missing.length} part(s) are still missing.`, missing }, 409);
  const mp = env.BUCKET.resumeMultipartUpload(u.key, u.r2_upload_id);
  try { await mp.complete(have.map((p) => ({ partNumber: p.n, etag: p.etag }))); }
  catch (e) { return fail(500, `Storage could not assemble the file: ${e instanceof Error ? e.message : e}`); }
  const head = await env.BUCKET.head(u.key);
  if (!head || head.size !== u.size) return fail(500, 'The stored file is not the size that was uploaded. Please upload it again.');
  const sample = await env.BUCKET.get(u.key, { range: { offset: 0, length: Math.min(u.size, 512 * 1024) } });
  const info = inspectMp3(new Uint8Array(await (sample as R2ObjectBody).arrayBuffer()), u.size);
  if (!info.ok) {
    await env.BUCKET.delete(u.key);
    await env.DB.prepare("UPDATE uploads SET status='aborted' WHERE id=?").bind(id).run();
    return fail(422, info.reason);
  }
  await env.DB.prepare("UPDATE uploads SET status='complete', duration=?, completed_at=? WHERE id=?").bind(info.durationSeconds, Date.now(), id).run();
  return json({ id, duration: info.durationSeconds, size: u.size, filename: u.filename, bitrate: info.bitrate, vbr: info.vbr });
}

export async function abortUpload(env: Env, id: string): Promise<Response> {
  const u = await row(env, id);
  if (!u) return fail(404, 'Upload not found.');
  if (u.status === 'uploading') { try { await env.BUCKET.resumeMultipartUpload(u.key, u.r2_upload_id).abort(); } catch { /* already gone */ } }
  if (u.status !== 'complete') await env.DB.prepare("UPDATE uploads SET status='aborted' WHERE id=?").bind(id).run();
  return json({ ok: true });
}
