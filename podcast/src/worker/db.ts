import { DEFAULT_SETTINGS, type Episode, type Settings } from '../shared/types';
import type { Env } from './env';

export const siteUrl = (env: Env): string => (env.SITE_URL || 'https://podcast.deeley.org').replace(/\/+$/, '');
export const audioUrl = (env: Env, ep: Pick<Episode, 'audio_key'>): string => `${siteUrl(env)}/audio/${ep.audio_key.split('/').pop()}`;

export async function getSettings(env: Env): Promise<Settings> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key='settings'").first<{ value: string }>();
  let stored: Partial<Settings> = {};
  try { stored = row ? JSON.parse(row.value) : {}; } catch { /* fall back to defaults */ }
  return { ...DEFAULT_SETTINGS, ...stored, site_url: siteUrl(env), social: { ...DEFAULT_SETTINGS.social, ...(stored.social ?? {}) } };
}

export async function saveSettings(env: Env, s: Settings): Promise<void> {
  await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES('settings',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").bind(JSON.stringify(s), Date.now()).run();
}

export async function settingsUpdatedAt(env: Env): Promise<number> {
  return (await env.DB.prepare("SELECT updated_at FROM settings WHERE key='settings'").first<{ updated_at: number }>())?.updated_at ?? 0;
}

/** A scheduled episode counts as live from its publish_at moment even before the cron job flips its status. */
export const LIVE_SQL = "(status='published' OR (status='scheduled' AND publish_at IS NOT NULL AND publish_at<=?1))";
export const pubDateOf = (e: Episode): number => e.published_at ?? e.publish_at ?? e.created_at;
export const isLive = (e: Episode, t = Date.now()): boolean => e.status === 'published' || (e.status === 'scheduled' && e.publish_at !== null && e.publish_at <= t);

const ORDER = 'COALESCE(published_at, publish_at, created_at) DESC, created_at DESC';
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

export async function listLive(env: Env, opts: { q?: string; limit: number; offset: number }): Promise<{ rows: Episode[]; total: number }> {
  const t = Date.now();
  const q = (opts.q ?? '').trim();
  const where = q ? `${LIVE_SQL} AND (title LIKE ?2 ESCAPE '\\' OR subtitle LIKE ?2 ESCAPE '\\' OR description LIKE ?2 ESCAPE '\\')` : LIVE_SQL;
  const args: unknown[] = q ? [t, `%${likeEscape(q)}%`] : [t];
  const total = (await env.DB.prepare(`SELECT COUNT(*) c FROM episodes WHERE ${where}`).bind(...args).first<{ c: number }>())?.c ?? 0;
  const { results } = await env.DB.prepare(`SELECT * FROM episodes WHERE ${where} ORDER BY ${ORDER} LIMIT ${opts.limit | 0} OFFSET ${opts.offset | 0}`).bind(...args).all<Episode>();
  return { rows: results, total };
}

export async function liveBySlug(env: Env, slug: string): Promise<Episode | null> {
  return env.DB.prepare(`SELECT * FROM episodes WHERE slug=?2 AND ${LIVE_SQL}`).bind(Date.now(), slug).first<Episode>();
}
export const episodeById = (env: Env, id: string) => env.DB.prepare('SELECT * FROM episodes WHERE id=?').bind(id).first<Episode>();

export async function listAdmin(env: Env, status?: string): Promise<Episode[]> {
  const sql = status && status !== 'all' ? `SELECT * FROM episodes WHERE status=? ORDER BY ${ORDER}` : `SELECT * FROM episodes ORDER BY ${ORDER}`;
  const stmt = env.DB.prepare(sql);
  const { results } = await (status && status !== 'all' ? stmt.bind(status) : stmt).all<Episode>();
  return results;
}

/** A short string that changes whenever anything that appears in the feed changes. */
export async function feedVersion(env: Env): Promise<string> {
  const t = Date.now();
  const r = await env.DB.prepare(`SELECT COUNT(*) c, COALESCE(MAX(updated_at),0) m FROM episodes WHERE ${LIVE_SQL}`).bind(t).first<{ c: number; m: number }>();
  return `${r?.c ?? 0}-${r?.m ?? 0}-${await settingsUpdatedAt(env)}`;
}

export async function uniqueSlug(env: Env, base: string, exceptId?: string): Promise<string> {
  const root = base || 'episode';
  for (let i = 0; i < 200; i++) {
    const cand = i === 0 ? root : `${root}-${i + 1}`;
    const hit = await env.DB.prepare('SELECT id FROM episodes WHERE slug=?').bind(cand).first<{ id: string }>();
    if (!hit || hit.id === exceptId) return cand;
  }
  return `${root}-${crypto.randomUUID().slice(0, 8)}`;
}

export function bump(env: Env, kind: string, episodeId: string, ctx?: ExecutionContext): void {
  const day = new Date().toISOString().slice(0, 10);
  const p = env.DB.prepare('INSERT INTO stats(day,episode_id,kind,count) VALUES(?,?,?,1) ON CONFLICT(day,episode_id,kind) DO UPDATE SET count=count+1').bind(day, episodeId, kind).run().catch(() => undefined);
  ctx?.waitUntil(p);
}
