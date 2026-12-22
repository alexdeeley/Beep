import { runBackup } from './backup';
import type { Env } from './env';
import { checkLiveFeed } from './feed';

const stamp = (env: Env, key: string) => env.DB.prepare('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at').bind(key, new Date().toISOString(), Date.now()).run();

/** Turns scheduled episodes whose time has come into published ones. Safe to run any number of times. */
export async function publishDue(env: Env): Promise<{ published: number }> {
  const t = Date.now();
  const r = await env.DB.prepare("UPDATE episodes SET status='published', published_at=COALESCE(published_at, publish_at), publish_at=NULL, updated_at=? WHERE status='scheduled' AND publish_at IS NOT NULL AND publish_at<=?").bind(t, t).run();
  const published = r.meta.changes ?? 0;
  if (published) { const { report } = await checkLiveFeed(env); if (!report.ok) console.error('feed invalid after scheduled publish', report.errors); }
  await stamp(env, 'cron_publish_last');
  return { published };
}

/** Cleans up uploads abandoned for more than three days so storage does not fill with half-finished files. */
export async function cleanupUploads(env: Env): Promise<number> {
  const old = (await env.DB.prepare("SELECT id, key, r2_upload_id FROM uploads WHERE status='uploading' AND created_at<?").bind(Date.now() - 3 * 86400000).all<{ id: string; key: string; r2_upload_id: string }>()).results;
  for (const u of old) {
    try { await env.BUCKET.resumeMultipartUpload(u.key, u.r2_upload_id).abort(); } catch { /* already gone */ }
    await env.DB.prepare("UPDATE uploads SET status='aborted' WHERE id=?").bind(u.id).run();
  }
  return old.length;
}

export async function runScheduled(event: { cron: string }, env: Env): Promise<void> {
  if (event.cron === '0 3 * * *') { await runBackup(env); await cleanupUploads(env); return; }
  await publishDue(env);
}
