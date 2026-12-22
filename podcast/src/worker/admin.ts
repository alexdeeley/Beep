import type { Episode, StepResult } from '../shared/types';
import { isHttpUrl, slugify } from '../shared/util';
import { AuthError, requireAdmin, sameOrigin } from './auth';
import { audioUrl, episodeById, getSettings, listAdmin, saveSettings, siteUrl, uniqueSlug, LIVE_SQL } from './db';
import type { Env } from './env';
import { checkLiveFeed } from './feed';
import { artworkProblem, imageInfo } from './image';
import { parseSettings } from './settings';
import { abortUpload, completeUpload, createUpload, putPart, uploadStatus } from './uploads';
import { exportBackup, runBackup } from './backup';

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);
const UUID = /^[0-9a-f-]{36}$/;

async function decorate(env: Env, e: Episode) {
  const s = await getSettings(env);
  return { ...e, audio_url: audioUrl(env, e), page_url: `${siteUrl(env)}/episodes/${e.slug}`, artwork_url: e.artwork_id ? `${siteUrl(env)}/artwork/${e.artwork_id}/300.jpg` : null, show_default_artwork: !!s.default_episode_artwork_id };
}

/** Reads and checks episode fields from a request body. */
function parseEpisode(b: any, partial: boolean): { v?: Partial<Episode>; errors?: string[] } {
  const errors: string[] = [], v: Partial<Episode> = {};
  const has = (k: string) => k in b;
  const text = (k: keyof Episode, max: number, required = false) => { if (has(k as string) || (required && !partial)) { const x = String(b[k] ?? '').trim().slice(0, max); if (required && !x) errors.push(`Please give the episode a ${k === 'title' ? 'title' : String(k)}.`); (v as any)[k] = x; } };
  text('title', 200, true); text('subtitle', 255); text('description', 4000); text('show_notes', 50000);
  const num = (k: 'episode_number' | 'season_number') => { if (has(k)) { const raw = b[k]; if (raw === null || raw === '') v[k] = null; else { const n = Number(raw); if (!Number.isInteger(n) || n < 0 || n > 9999) errors.push(`${k === 'episode_number' ? 'Episode' : 'Season'} number must be a whole number.`); else v[k] = n; } } };
  num('episode_number'); num('season_number');
  if (has('episode_type')) { if (!['full', 'trailer', 'bonus'].includes(b.episode_type)) errors.push('Episode type must be full, trailer or bonus.'); else v.episode_type = b.episode_type; }
  if (has('explicit')) { if (!['default', 'yes', 'no'].includes(b.explicit)) errors.push('Explicit must be default, yes or no.'); else v.explicit = b.explicit; }
  if (has('website_url')) { const u = String(b.website_url ?? '').trim(); if (u && !isHttpUrl(u)) errors.push('The episode website address must start with https://.'); else v.website_url = u; }
  if (has('publish_at')) { if (b.publish_at === null || b.publish_at === '') v.publish_at = null; else { const n = Number(b.publish_at); if (!Number.isFinite(n) || n < 0) errors.push('That publication date is not valid.'); else v.publish_at = Math.round(n); } }
  if (has('artwork_id')) { const a = String(b.artwork_id ?? ''); if (a && !UUID.test(a)) errors.push('Bad artwork id.'); else v.artwork_id = a || null; }
  if (has('slug')) { const s = slugify(String(b.slug ?? '')); if (!s) errors.push('The page address cannot be empty.'); else v.slug = s; }
  return errors.length ? { errors } : { v };
}

async function createEpisode(env: Env, b: any): Promise<Response> {
  const uploadId = String(b?.upload_id ?? '');
  if (!UUID.test(uploadId)) return fail(400, 'Upload an MP3 first.');
  const existing = await env.DB.prepare('SELECT * FROM episodes WHERE upload_id=?').bind(uploadId).first<Episode>();
  if (existing) return json({ episode: await decorate(env, existing), reused: true });
  const up = await env.DB.prepare("SELECT * FROM uploads WHERE id=? AND status='complete'").bind(uploadId).first<{ key: string; size: number; duration: number | null }>();
  if (!up) return fail(409, 'That upload is not finished yet.');
  const { v, errors } = parseEpisode(b, false);
  if (errors) return fail(400, errors[0]!, { errors });
  const now = Date.now();
  const e: Episode = {
    id: crypto.randomUUID(), guid: crypto.randomUUID(), slug: await uniqueSlug(env, slugify(v!.title ?? '') || 'episode'),
    title: v!.title!, subtitle: v!.subtitle ?? '', description: v!.description ?? '', show_notes: v!.show_notes ?? '',
    episode_number: v!.episode_number ?? null, season_number: v!.season_number ?? null, episode_type: v!.episode_type ?? 'full',
    status: 'draft', publish_at: v!.publish_at ?? null, published_at: null, explicit: v!.explicit ?? 'default', website_url: v!.website_url ?? '',
    audio_key: up.key, audio_size: up.size, audio_type: 'audio/mpeg', audio_duration: up.duration ?? 0, upload_id: uploadId, artwork_id: v!.artwork_id ?? null, transcript_key: null, created_at: now, updated_at: now,
  };
  try {
    await env.DB.prepare('INSERT INTO episodes(id,guid,slug,title,subtitle,description,show_notes,episode_number,season_number,episode_type,status,publish_at,published_at,explicit,website_url,audio_key,audio_size,audio_type,audio_duration,upload_id,artwork_id,transcript_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(e.id, e.guid, e.slug, e.title, e.subtitle, e.description, e.show_notes, e.episode_number, e.season_number, e.episode_type, e.status, e.publish_at, e.published_at, e.explicit, e.website_url, e.audio_key, e.audio_size, e.audio_type, e.audio_duration, e.upload_id, e.artwork_id, e.transcript_key, e.created_at, e.updated_at).run();
  } catch {
    const again = await env.DB.prepare('SELECT * FROM episodes WHERE upload_id=?').bind(uploadId).first<Episode>();
    if (again) return json({ episode: await decorate(env, again), reused: true });
    return fail(500, 'Could not save the episode. Please try again.');
  }
  return json({ episode: await decorate(env, e) }, 201);
}

async function patchEpisode(env: Env, e: Episode, b: any): Promise<Response> {
  const { v, errors } = parseEpisode(b, true);
  if (errors) return fail(400, errors[0]!, { errors });
  const patch = { ...v! };
  if (patch.slug && patch.slug !== e.slug) {
    if (e.published_at) return fail(409, 'The page address cannot change once an episode has been published, because listeners may already have the link.');
    patch.slug = await uniqueSlug(env, patch.slug, e.id);
  }
  const keys = Object.keys(patch) as (keyof Episode)[];
  if (!keys.length) return json({ episode: await decorate(env, e) });
  // A scheduled episode whose date moves into the past would publish immediately; keep that explicit.
  const sets = keys.map((k) => `${k}=?`).join(', ');
  await env.DB.prepare(`UPDATE episodes SET ${sets}, updated_at=? WHERE id=?`).bind(...keys.map((k) => (patch as any)[k]), Date.now(), e.id).run();
  return json({ episode: await decorate(env, (await episodeById(env, e.id))!) });
}

function publishProblems(e: Episode): string[] {
  const p: string[] = [];
  if (!e.title.trim()) p.push('The episode needs a title.');
  if (!e.description.trim() && !e.show_notes.trim()) p.push('Add a description or show notes. Apple Podcasts and Spotify reject episodes without one.');
  if (!(e.audio_duration > 0)) p.push('The audio length could not be read. Upload the MP3 again.');
  if (!e.slug) p.push('The episode needs a page address.');
  return p;
}

async function publish(env: Env, e: Episode, when: number | null): Promise<Response> {
  const steps: StepResult[] = [];
  const stop = (status: number, step: StepResult) => { steps.push(step); return json({ ok: false, steps, error: step.detail ?? step.name }, status); };
  const head = await env.BUCKET.head(e.audio_key);
  if (!head) return stop(422, { name: 'Audio file is in storage', ok: false, detail: 'The MP3 is missing from storage. Upload the episode again.' });
  if (head.size !== e.audio_size) return stop(422, { name: 'Audio file is in storage', ok: false, detail: `The stored file is ${head.size} bytes but the episode expects ${e.audio_size}. Upload it again.` });
  steps.push({ name: 'Audio file is in storage', ok: true, detail: `${(head.size / 1048576).toFixed(1)} MB` });

  const problems = publishProblems(e);
  if (problems.length) return stop(422, { name: 'Episode details are complete', ok: false, detail: problems.join(' ') });
  steps.push({ name: 'Episode details are complete', ok: true });

  const t = Date.now();
  const at = when ?? t;
  const future = at > t + 1000;
  const next: Episode = future ? { ...e, status: 'scheduled', publish_at: at } : { ...e, status: 'published', publish_at: null, published_at: e.published_at ?? at };
  const check = await checkLiveFeed(env, next);
  if (!check.report.ok) return stop(422, { name: 'Feed would be valid', ok: false, detail: check.report.errors.join(' ') });
  steps.push({ name: 'Feed would be valid', ok: true, detail: check.report.warnings.length ? `${check.report.warnings.length} suggestion(s)` : undefined });

  await env.DB.prepare('UPDATE episodes SET status=?, publish_at=?, published_at=?, updated_at=? WHERE id=?').bind(next.status, next.publish_at, next.published_at, t, e.id).run();
  steps.push({ name: future ? 'Scheduled' : 'Published', ok: true, detail: future ? `Goes live ${new Date(at).toUTCString()}` : undefined });

  const after = await checkLiveFeed(env);
  const inFeed = future || after.xml.includes(`>${e.guid}</guid>`);
  if (!inFeed || !after.report.ok) return stop(500, { name: 'Feed updated', ok: false, detail: !inFeed ? 'The episode saved but is not in the feed yet. Press Publish again to retry.' : after.report.errors.join(' ') });
  steps.push({ name: 'Feed updated', ok: true, detail: `${after.report.episodes} episode(s) in feed.xml` });
  return json({ ok: true, steps, episode: await decorate(env, (await episodeById(env, e.id))!) });
}

async function artwork(request: Request, env: Env): Promise<Response> {
  const form = await request.formData().catch(() => null);
  const f = (k: string) => { const x = form?.get(k); return x && typeof x !== 'string' ? (x as unknown as File) : null; };
  const original = f('original'), feed = f('feed'), w600 = f('w600'), w300 = f('w300');
  if (!original || !feed || !w600 || !w300) return fail(400, 'The image was not prepared correctly. Choose it again.');
  if (original.size > 25 * 1048576) return fail(413, 'That image is over 25 MB.');
  const [ob, fb, b6, b3] = await Promise.all([original, feed, w600, w300].map(async (x) => new Uint8Array(await x.arrayBuffer())));
  const oi = imageInfo(ob!), fi = imageInfo(fb!);
  const p1 = artworkProblem(oi, { minSide: 1400, maxSide: 12000 }); if (p1) return fail(422, p1);
  const p2 = artworkProblem(fi, { minSide: 1400, maxSide: 3000 }); if (p2) return fail(422, `Prepared copy: ${p2}`);
  if (fi!.type !== 'jpeg' || imageInfo(b6!)?.type !== 'jpeg' || imageInfo(b3!)?.type !== 'jpeg') return fail(422, 'Prepared copies must be JPEG.');
  const id = crypto.randomUUID(), base = `podcast/artwork/${id}`;
  await Promise.all([
    env.BUCKET.put(`${base}/original`, ob!, { httpMetadata: { contentType: oi!.type === 'png' ? 'image/png' : 'image/jpeg' } }),
    env.BUCKET.put(`${base}/feed.jpg`, fb!, { httpMetadata: { contentType: 'image/jpeg' } }),
    env.BUCKET.put(`${base}/600.jpg`, b6!, { httpMetadata: { contentType: 'image/jpeg' } }),
    env.BUCKET.put(`${base}/300.jpg`, b3!, { httpMetadata: { contentType: 'image/jpeg' } }),
  ]);
  return json({ artwork_id: id, original: { width: oi!.width, height: oi!.height }, url: `${siteUrl(env)}/artwork/${id}/600.jpg` }, 201);
}

async function overview(env: Env) {
  const t = Date.now();
  const counts = (await env.DB.prepare(`SELECT status, COUNT(*) c FROM episodes GROUP BY status`).all<{ status: string; c: number }>()).results;
  const by = Object.fromEntries(counts.map((r) => [r.status, r.c]));
  const live = (await env.DB.prepare(`SELECT COUNT(*) c FROM episodes WHERE ${LIVE_SQL}`).bind(t).first<{ c: number }>())?.c ?? 0;
  const latestPub = await env.DB.prepare(`SELECT * FROM episodes WHERE ${LIVE_SQL} ORDER BY COALESCE(published_at,publish_at) DESC LIMIT 1`).bind(t).first<Episode>();
  const latestUpload = await env.DB.prepare("SELECT filename, size, completed_at FROM uploads WHERE status='complete' ORDER BY completed_at DESC LIMIT 1").first();
  const bytes = (await env.DB.prepare('SELECT COALESCE(SUM(audio_size),0) s FROM episodes').first<{ s: number }>())?.s ?? 0;
  const feed = await checkLiveFeed(env);
  const s = await getSettings(env);
  return {
    published: live, drafts: by.draft ?? 0, scheduled: by.scheduled ?? 0, archived: by.archived ?? 0,
    latest_published: latestPub ? await decorate(env, latestPub) : null, latest_upload: latestUpload,
    audio_bytes: bytes, feed: { ok: feed.report.ok, errors: feed.report.errors, warnings: feed.report.warnings, episodes: feed.report.episodes, url: `${siteUrl(env)}/feed.xml` },
    distribution: { apple_url: s.apple_url, spotify_url: s.spotify_url, status: s.distribution_status },
  };
}

async function system(env: Env) {
  let bucket = false, bucketNote = '';
  try { await env.BUCKET.list({ limit: 1 }); bucket = true; } catch (e) { bucketNote = String(e); }
  let db = false;
  try { await env.DB.prepare('SELECT 1 FROM episodes LIMIT 1').first(); db = true; } catch { /* not migrated */ }
  const cron = async (k: string) => (await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(k).first<{ value: string }>())?.value ?? null;
  let used = 0, objects = 0; let cursor: string | undefined;
  do { const l = await env.BUCKET.list({ prefix: 'podcast/', cursor, limit: 1000 }); for (const o of l.objects) { used += o.size; objects++; } cursor = l.truncated ? l.cursor : undefined; } while (cursor && objects < 20000);
  const stuck = (await env.DB.prepare("SELECT COUNT(*) c FROM uploads WHERE status='uploading'").first<{ c: number }>())?.c ?? 0;
  const backups = (await env.BUCKET.list({ prefix: 'podcast/backups/' })).objects.map((o) => ({ key: o.key, size: o.size, uploaded: o.uploaded.getTime() })).reverse().slice(0, 10);
  return { site_url: siteUrl(env), access_configured: !!(env.ACCESS_AUD && env.ACCESS_TEAM_DOMAIN), restricted_to_emails: !!env.ADMIN_EMAILS, database: db, storage: bucket, storage_note: bucketNote, storage_bytes: used, storage_objects: objects, unfinished_uploads: stuck, last_publish_check: await cron('cron_publish_last'), last_backup: await cron('cron_backup_last'), backups };
}

async function analytics(env: Env) {
  const since = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const daily = (await env.DB.prepare("SELECT day, kind, SUM(count) c FROM stats WHERE day>=? AND kind IN ('audio_request','audio_start') GROUP BY day, kind ORDER BY day").bind(since).all<{ day: string; kind: string; c: number }>()).results;
  const top = (await env.DB.prepare("SELECT s.episode_id id, e.title, e.slug, SUM(CASE WHEN s.kind='audio_start' THEN s.count ELSE 0 END) starts, SUM(CASE WHEN s.kind='audio_request' THEN s.count ELSE 0 END) requests FROM stats s LEFT JOIN episodes e ON e.audio_key = 'podcast/audio/' || s.episode_id || '.mp3' WHERE s.day>=? AND s.kind IN ('audio_start','audio_request') GROUP BY s.episode_id ORDER BY starts DESC LIMIT 10").bind(since).all()).results;
  const feed = (await env.DB.prepare("SELECT COALESCE(SUM(count),0) c FROM stats WHERE kind='feed' AND day>=?").bind(since).first<{ c: number }>())?.c ?? 0;
  return { since, daily, top, feed_requests: feed, note: 'These are counts of requests to the audio files, not listeners. Podcast apps download ahead, resume, and get fetched by directories, so one listener can make several requests and some requests are never played. No IP addresses or listener identities are stored.' };
}

export async function handleAdminApi(request: Request, env: Env, ctx: ExecutionContext, path: string[]): Promise<Response> {
  try {
    const user = await requireAdmin(request, env);
    if (!sameOrigin(request)) return fail(403, 'Request blocked: it did not come from the admin page.');
    const [a, b, c, d] = path;
    const m = request.method;
    const body = async () => (await request.json().catch(() => ({}))) as any;

    if (a === 'me') return json({ email: user.email });
    if (a === 'overview' && m === 'GET') return json(await overview(env));
    if (a === 'system' && m === 'GET') return json(await system(env));
    if (a === 'analytics' && m === 'GET') return json(await analytics(env));

    if (a === 'settings') {
      if (m === 'GET') return json(await getSettings(env));
      if (m === 'PUT') { const r = parseSettings(await body(), await getSettings(env)); if (!r.value) return fail(400, r.errors![0]!, { errors: r.errors }); await saveSettings(env, r.value); return json(await getSettings(env)); }
    }
    if (a === 'artwork' && m === 'PUT') return artwork(request, env);
    if (a === 'feed' && b === 'check' && m === 'GET') {
      const { report } = await checkLiveFeed(env);
      const checked = [];
      for (const enc of report.enclosures) {
        const id = enc.url.split('/').pop()?.replace(/\.mp3$/, '') ?? '';
        const h = UUID.test(id) ? await env.BUCKET.head(`podcast/audio/${id}.mp3`) : null;
        checked.push({ ...enc, reachable: !!h, size_matches: !!h && h.size === enc.length });
      }
      const problems = checked.filter((x) => !x.reachable || !x.size_matches).map((x) => `${x.url}: ${x.reachable ? 'size differs from the feed' : 'file missing from storage'}`);
      return json({ ...report, ok: report.ok && !problems.length, errors: [...report.errors, ...problems], enclosures: checked });
    }

    if (a === 'uploads') {
      if (!b && m === 'POST') return createUpload(request, env);
      if (b && !c && m === 'GET') return uploadStatus(env, b);
      if (b && !c && m === 'DELETE') return abortUpload(env, b);
      if (b && c === 'parts' && d && m === 'PUT') return putPart(request, env, b, Number(d));
      if (b && c === 'complete' && m === 'POST') return completeUpload(env, b);
    }

    if (a === 'backup') {
      if (b === 'export' && m === 'GET') { const data = await exportBackup(env); return new Response(JSON.stringify(data, null, 2), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="podcast-backup-${new Date().toISOString().slice(0, 10)}.json"`, 'cache-control': 'no-store' } }); }
      if (b === 'run' && m === 'POST') return json(await runBackup(env));
    }

    if (a === 'episodes') {
      if (!b) {
        if (m === 'GET') { const rows = await listAdmin(env, new URL(request.url).searchParams.get('status') ?? 'all'); return json({ episodes: await Promise.all(rows.map((e) => decorate(env, e))) }); }
        if (m === 'POST') return createEpisode(env, await body());
      } else {
        const e = await episodeById(env, b);
        if (!e) return fail(404, 'Episode not found.');
        if (!c) {
          if (m === 'GET') return json({ episode: await decorate(env, e) });
          if (m === 'PATCH') return patchEpisode(env, e, await body());
          if (m === 'DELETE') {
            const u = new URL(request.url);
            if (e.status === 'published' || e.status === 'scheduled') return fail(409, 'Unpublish this episode before deleting it.');
            if (u.searchParams.get('confirm') !== e.slug) return fail(400, `Type the episode's page address (${e.slug}) to confirm deletion.`);
            await env.DB.prepare('DELETE FROM episodes WHERE id=?').bind(e.id).run();
            if (u.searchParams.get('audio') === '1') await env.BUCKET.delete(e.audio_key);
            return json({ ok: true, audio_deleted: u.searchParams.get('audio') === '1' });
          }
        }
        if (c === 'publish' && m === 'POST') { const j = await body(); const w = j.when === undefined || j.when === null ? (e.publish_at ?? null) : Number(j.when); return publish(env, e, w !== null && Number.isFinite(w) ? w : null); }
        if (c === 'schedule' && m === 'POST') { const j = await body(); const w = Number(j.when); if (!Number.isFinite(w) || w <= Date.now()) return fail(400, 'Pick a date and time in the future.'); return publish(env, e, w); }
        if (c === 'unpublish' && m === 'POST') { await env.DB.prepare("UPDATE episodes SET status='draft', updated_at=? WHERE id=?").bind(Date.now(), e.id).run(); return json({ ok: true, episode: await decorate(env, (await episodeById(env, e.id))!) }); }
        if (c === 'archive' && m === 'POST') { await env.DB.prepare("UPDATE episodes SET status='archived', updated_at=? WHERE id=?").bind(Date.now(), e.id).run(); return json({ ok: true, episode: await decorate(env, (await episodeById(env, e.id))!) }); }
      }
    }
    return fail(404, 'Not found.');
  } catch (e) {
    if (e instanceof AuthError) return fail(e.status, e.message);
    console.error('admin api error', e);
    return fail(500, 'Something went wrong on the server. Try again.');
  }
}
