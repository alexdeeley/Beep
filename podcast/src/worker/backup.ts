import type { Env } from './env';
import { siteUrl } from './db';

export async function exportBackup(env: Env) {
  const all = async (sql: string) => (await env.DB.prepare(sql).all()).results;
  return {
    format: 'how-to-be-podcast-backup/1', exported_at: new Date().toISOString(), site: siteUrl(env),
    note: 'Audio files and artwork are stored in R2 and are not inside this file. Episode rows contain the R2 keys.',
    settings: await all('SELECT * FROM settings'), episodes: await all('SELECT * FROM episodes'), uploads: await all("SELECT * FROM uploads WHERE status='complete'"), stats: await all('SELECT * FROM stats'),
  };
}

/** Writes today's backup to R2 and keeps the newest 30. */
export async function runBackup(env: Env): Promise<{ key: string; bytes: number }> {
  const data = JSON.stringify(await exportBackup(env));
  const key = `podcast/backups/${new Date().toISOString().slice(0, 10)}.json`;
  await env.BUCKET.put(key, data, { httpMetadata: { contentType: 'application/json' } });
  const list = (await env.BUCKET.list({ prefix: 'podcast/backups/' })).objects.map((o) => o.key).sort();
  for (const old of list.slice(0, Math.max(0, list.length - 30))) await env.BUCKET.delete(old);
  await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('cron_backup_last',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").bind(new Date().toISOString(), Date.now()).run();
  return { key, bytes: data.length };
}
