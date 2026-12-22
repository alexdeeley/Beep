import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFeedXml } from '../../src/shared/feedcheck';
import { makeMp3 } from '../helpers/mp3';
import { BASE, admin, logs, startServer, stopServer, token } from './server';

const PART = 8 * 1024 * 1024;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = (p: string, init: RequestInit = {}) => fetch(`${BASE}${p}`, init);
const feed = async () => (await get('/feed.xml')).text();

/** Uploads bytes the way the admin page does (8 MB parts) and returns the finished upload. */
async function upload(bytes: Uint8Array, name = 'episode.mp3') {
  const c = await admin('uploads', { method: 'POST', json: { filename: name, size: bytes.length, contentType: 'audio/mpeg' } });
  expect(c.status).toBe(201);
  const { id, totalParts } = c.body;
  for (let n = totalParts; n >= 1; n--) { // out of order on purpose
    const p = await admin(`uploads/${id}/parts/${n}`, { method: 'PUT', body: bytes.slice((n - 1) * PART, Math.min(bytes.length, n * PART)) });
    expect(p.status).toBe(200);
  }
  return { id, done: await admin(`uploads/${id}/complete`, { method: 'POST' }) };
}
async function newEpisode(title: string, extra: Record<string, unknown> = {}, frames = 400) {
  const { id, done } = await upload(makeMp3({ frames }), `${title}.mp3`);
  expect(done.status).toBe(200);
  const r = await admin('episodes', { method: 'POST', json: { upload_id: id, title, description: `About ${title}`, ...extra } });
  expect(r.status).toBe(201);
  return r.body.episode as any;
}
const publish = (id: string, when?: number) => admin(`episodes/${id}/publish`, { method: 'POST', json: when ? { when } : {} });

beforeAll(async () => { await startServer(); });
afterAll(() => { stopServer(); });

describe('public site before anything is published', () => {
  it('serves the home page, an empty valid feed, sitemap and robots', async () => {
    const home = await get('/'); expect(home.status).toBe(200);
    const html = await home.text(); expect(html).toContain('How To Be'); expect(html).toContain('first episode is on its way');
    expect(html).not.toContain('Apple Podcasts'); // not configured yet, so no button
    expect(html).toContain('href="/feed.xml"');
    const x = await feed(); expect(checkFeedXml(x).errors).toEqual([]);
    expect((await get('/feed.xml')).headers.get('content-type')).toContain('application/rss+xml');
    expect(await (await get('/robots.txt')).text()).toContain('Disallow: /admin');
    expect((await get('/sitemap.xml')).status).toBe(200);
    expect((await get('/artwork/placeholder.png')).status).toBe(200);
    expect((await get('/static/player.js')).status).toBe(200);
    expect((await get('/episodes/nope')).status).toBe(404);
    expect((await get('/nothing-here')).status).toBe(404);
  });
});

describe('administrator access', () => {
  it('locks the admin page and every admin API without a valid Access token', async () => {
    expect((await get('/admin')).status).toBe(401);
    expect((await get('/admin/assets/anything.js')).status).toBe(401);
    expect((await get('/admin/preview/00000000-0000-0000-0000-000000000000')).status).toBe(401);
    expect((await admin('overview', { auth: false })).status).toBe(401);
    expect((await admin('episodes', { auth: false })).status).toBe(401);
    expect((await admin('uploads', { method: 'POST', json: {}, auth: false })).status).toBe(401);
    const bad = await fetch(`${BASE}/api/admin/overview`, { headers: { 'cf-access-jwt-assertion': await token('alex@example.com', { aud: 'wrong' }) } });
    expect(bad.status).toBe(401);
    expect((await fetch(`${BASE}/api/admin/overview`, { headers: { 'cf-access-jwt-assertion': 'forged.token.value' } })).status).toBe(401);
  });
  it('serves the admin app to a signed-in administrator', async () => {
    const r = await get('/admin', { headers: { 'cf-access-jwt-assertion': await token() } });
    expect(r.status).toBe(200); expect(r.headers.get('cache-control')).toBe('no-store'); expect(await r.text()).toContain('<div id="root">');
    const me = await admin('me'); expect(me.body.email).toBe('alex@example.com');
  });
  it('refuses writes that do not come from the admin page itself', async () => {
    const r = await fetch(`${BASE}/api/admin/settings`, { method: 'PUT', headers: { 'cf-access-jwt-assertion': await token(), origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{"title":"hacked"}' });
    expect(r.status).toBe(403);
    const r2 = await fetch(`${BASE}/api/admin/settings`, { method: 'PUT', headers: { 'cf-access-jwt-assertion': await token(), 'content-type': 'application/json' }, body: '{"title":"hacked"}' });
    expect(r2.status).toBe(403);
    expect((await admin('settings')).body.title).toBe('How To Be with Alex Deeley');
  });
  it('does not allow writes on public routes', async () => {
    expect((await get('/feed.xml', { method: 'POST' })).status).toBe(405);
    expect((await get('/', { method: 'DELETE' })).status).toBe(405);
  });
});

describe('settings, artwork and distribution', () => {
  it('validates and saves settings', async () => {
    expect((await admin('settings', { method: 'PUT', json: { email: 'not-an-email' } })).status).toBe(400);
    expect((await admin('settings', { method: 'PUT', json: { apple_url: 'https://evil.example/x' } })).status).toBe(400);
    const ok = await admin('settings', { method: 'PUT', json: { email: 'alex@example.com', description: 'A show about being.' } });
    expect(ok.status).toBe(200); expect(ok.body.email).toBe('alex@example.com');
  });
  it('accepts square artwork, rejects the rest, and serves the prepared sizes', async () => {
    const img = async (w: number, h: number, fmt: 'png' | 'jpeg' = 'png') => sharp({ create: { width: w, height: h, channels: 3, background: '#223' } })[fmt]().toBuffer().then((b) => new Uint8Array(b));
    const form = async (w: number, h: number) => { const fd = new FormData(); fd.set('original', new Blob([await img(w, h)], { type: 'image/png' }), 'a.png'); fd.set('feed', new Blob([await img(Math.min(w, 3000), Math.min(h, 3000), 'jpeg')], { type: 'image/jpeg' }), 'f.jpg'); fd.set('w600', new Blob([await img(600, 600, 'jpeg')]), '6.jpg'); fd.set('w300', new Blob([await img(300, 300, 'jpeg')]), '3.jpg'); return fd; };
    expect((await admin('artwork', { method: 'PUT', body: await form(1600, 1200) })).status).toBe(422);
    expect((await admin('artwork', { method: 'PUT', body: await form(1000, 1000) })).status).toBe(422);
    const bad = new FormData(); bad.set('original', new Blob(['hello']), 'x.png'); expect((await admin('artwork', { method: 'PUT', body: bad })).status).toBe(400);
    const good = await admin('artwork', { method: 'PUT', body: await form(1600, 1600) });
    expect(good.status).toBe(201); const id = good.body.artwork_id;
    for (const f of ['feed.jpg', '600.jpg', '300.jpg', 'original']) expect((await get(`/artwork/${id}/${f}`)).status).toBe(200);
    expect((await get(`/artwork/${id}/feed.jpg`)).headers.get('content-type')).toBe('image/jpeg');
    expect((await get(`/artwork/${id}/secret`)).status).toBe(404);
    expect((await admin('settings', { method: 'PUT', json: { artwork_id: id } })).status).toBe(200);
    expect(await feed()).toContain(`${BASE}/artwork/${id}/feed.jpg`);
  });
});

describe('uploading audio', () => {
  it('uploads a large MP3 in parts, out of order, and measures its length', async () => {
    const bytes = makeMp3({ frames: 50000 }); // about 20 MB, 22 minutes
    expect(bytes.length).toBeGreaterThan(2 * PART);
    const { id, done } = await upload(bytes, 'big.mp3');
    expect(done.status).toBe(200); expect(done.body.duration).toBe(Math.round((50000 * 417 * 8) / 128000)); expect(done.body.size).toBe(bytes.length);
    const st = await admin(`uploads/${id}`); expect(st.body.status).toBe('complete');
  });
  it('can resume: reports which parts it has and only needs the rest', async () => {
    const bytes = makeMp3({ frames: 40000 });
    const c = await admin('uploads', { method: 'POST', json: { filename: 'resume.mp3', size: bytes.length, contentType: 'audio/mpeg' } });
    const { id, totalParts } = c.body;
    await admin(`uploads/${id}/parts/1`, { method: 'PUT', body: bytes.slice(0, PART) });
    const mid = await admin(`uploads/${id}`); expect(mid.body.parts).toEqual([1]); expect(mid.body.status).toBe('uploading');
    const early = await admin(`uploads/${id}/complete`, { method: 'POST' }); expect(early.status).toBe(409); expect(early.body.missing.length).toBe(totalParts - 1);
    for (let n = 2; n <= totalParts; n++) await admin(`uploads/${id}/parts/${n}`, { method: 'PUT', body: bytes.slice((n - 1) * PART, Math.min(bytes.length, n * PART)) });
    expect((await admin(`uploads/${id}/complete`, { method: 'POST' })).status).toBe(200);
  });
  it('rejects wrong-sized parts, non-MP3 names and files that are not audio', async () => {
    const c = await admin('uploads', { method: 'POST', json: { filename: 'x.mp3', size: 100, contentType: 'audio/mpeg' } });
    expect((await admin(`uploads/${c.body.id}/parts/1`, { method: 'PUT', body: new Uint8Array(50) })).status).toBe(400);
    expect((await admin(`uploads/${c.body.id}/parts/9`, { method: 'PUT', body: new Uint8Array(100) })).status).toBe(400);
    expect((await admin('uploads', { method: 'POST', json: { filename: 'x.wav', size: 100, contentType: 'audio/wav' } })).status).toBe(415);
    expect((await admin('uploads', { method: 'POST', json: { filename: 'x.mp3', size: 0 } })).status).toBe(400);
    expect((await admin('uploads', { method: 'POST', json: { filename: 'x.mp3', size: 600 * 1024 * 1024 } })).status).toBe(413);
    const fake = new TextEncoder().encode('this is a text file pretending to be an mp3. '.repeat(50));
    const { id, done } = await upload(fake, 'fake.mp3');
    expect(done.status).toBe(422); expect(done.body.error).toMatch(/MP3/);
    expect((await get(`/audio/${id}.mp3`)).status).toBe(404); // removed from storage
  });
  it('lets an unfinished upload be cancelled', async () => {
    const c = await admin('uploads', { method: 'POST', json: { filename: 'x.mp3', size: 100, contentType: 'audio/mpeg' } });
    expect((await admin(`uploads/${c.body.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await admin(`uploads/${c.body.id}/parts/1`, { method: 'PUT', body: new Uint8Array(100) })).status).toBe(409);
  });
});

describe('episode life cycle: draft, publish, edit, unpublish, delete', () => {
  let ep: any;
  it('creates a draft that is invisible to the public, and creating twice is harmless', async () => {
    const up = await upload(makeMp3({ frames: 3000 }), 'first.mp3');
    const body = { upload_id: up.id, title: 'First & Best Episode', subtitle: 'A start', description: 'The beginning of everything.', show_notes: 'Read more at https://example.com/notes\n\nSecond paragraph.', episode_number: 1, season_number: 1 };
    const a = await admin('episodes', { method: 'POST', json: body }); expect(a.status).toBe(201);
    const b = await admin('episodes', { method: 'POST', json: body }); expect(b.status).toBe(200); expect(b.body.reused).toBe(true); expect(b.body.episode.id).toBe(a.body.episode.id);
    ep = a.body.episode;
    expect(ep.status).toBe('draft'); expect(ep.slug).toBe('first-and-best-episode'); expect(ep.guid).toMatch(/^[0-9a-f-]{36}$/);
    expect(ep.audio_url).toBe(`${BASE}/audio/${up.id}.mp3`); expect(ep.audio_duration).toBe(Math.round((3000 * 417 * 8) / 128000));
    expect((await get(`/episodes/${ep.slug}`)).status).toBe(404);
    expect(await feed()).not.toContain(ep.guid);
    expect(await (await get('/sitemap.xml')).text()).not.toContain(ep.slug);
    const prev = await get(`/admin/preview/${ep.id}`, { headers: { 'cf-access-jwt-assertion': await token() } });
    expect(prev.status).toBe(200); const ph = await prev.text(); expect(ph).toContain('Preview only'); expect(ph).toContain('noindex');
    expect((await admin('episodes?status=draft')).body.episodes.length).toBeGreaterThanOrEqual(1);
  });
  it('rejects bad episode details with plain messages', async () => {
    const up = await upload(makeMp3({ frames: 100 }));
    expect((await admin('episodes', { method: 'POST', json: { upload_id: up.id, title: '' } })).status).toBe(400);
    expect((await admin('episodes', { method: 'POST', json: { upload_id: up.id, title: 'x', episode_number: 'abc' } })).status).toBe(400);
    expect((await admin('episodes', { method: 'POST', json: { upload_id: up.id, title: 'x', website_url: 'javascript:alert(1)' } })).status).toBe(400);
    expect((await admin('episodes', { method: 'POST', json: { upload_id: 'not-a-real-upload', title: 'x' } })).status).toBe(400);
  });
  it('refuses to publish an episode without a description, then publishes step by step', async () => {
    const bare = await newEpisode('Bare', { description: '', show_notes: '' });
    const no = await publish(bare.id); expect(no.status).toBe(422); expect(no.body.steps.at(-1).ok).toBe(false); expect(no.body.error).toMatch(/description/i);
    expect((await get(`/episodes/${bare.slug}`)).status).toBe(404);
    const r = await publish(ep.id);
    expect(r.status).toBe(200); expect(r.body.ok).toBe(true); expect(r.body.steps.every((s: any) => s.ok)).toBe(true);
    expect(r.body.steps.map((s: any) => s.name)).toEqual(['Audio file is in storage', 'Episode details are complete', 'Feed would be valid', 'Published', 'Feed updated']);
    expect(r.body.episode.status).toBe('published');
    const again = await publish(ep.id); expect(again.status).toBe(200); // idempotent
    ep = r.body.episode;
  });
  it('puts the episode in a valid feed with the right enclosure', async () => {
    const x = await feed(); const rep = checkFeedXml(x);
    expect(rep.errors).toEqual([]); expect(rep.episodes).toBe(1);
    expect(x).toContain(`>${ep.guid}</guid>`); expect(x).toContain('<title>First &amp; Best Episode</title>');
    const enc = rep.enclosures[0]!; expect(enc.url).toBe(ep.audio_url); expect(enc.length).toBe(ep.audio_size); expect(enc.type).toBe('audio/mpeg');
    const head = await get(enc.url.replace(BASE, ''), { method: 'HEAD' }); expect(Number(head.headers.get('content-length'))).toBe(enc.length);
    const c = await admin('feed/check'); expect(c.body.ok).toBe(true); expect(c.body.enclosures[0].reachable).toBe(true); expect(c.body.enclosures[0].size_matches).toBe(true);
  });
  it('caches the feed and answers If-None-Match with 304', async () => {
    const r1 = await get('/feed.xml'); const etag = r1.headers.get('etag')!; expect(etag).toBeTruthy();
    const r2 = await get('/feed.xml', { headers: { 'if-none-match': etag } }); expect(r2.status).toBe(304);
    expect((await get('/feed.xml', { method: 'HEAD' })).status).toBe(200);
  });
  it('shows the public episode page and lists it on the home page', async () => {
    const page = await get(`/episodes/${ep.slug}`); expect(page.status).toBe(200);
    const h = await page.text();
    for (const t of ['First &amp; Best Episode', 'og:title', 'application/ld+json', 'PodcastEpisode', 'data-play', `href="${BASE}/audio/`, 'Download MP3', 'Show notes', '<a href="https://example.com/notes"', 'Subscribe']) expect(h).toContain(t);
    expect(h).not.toContain('<script>alert');
    const home = await (await get('/')).text(); expect(home).toContain('Latest episode'); expect(home).toContain('First &amp; Best Episode');
    expect(await (await get('/sitemap.xml')).text()).toContain(`/episodes/${ep.slug}`);
  });
  it('streams audio with byte-range support', async () => {
    const path = `/audio/${ep.audio_key.split('/').pop()}`; const size = ep.audio_size;
    const full = await get(path); expect(full.status).toBe(200); expect(full.headers.get('content-type')).toBe('audio/mpeg'); expect(full.headers.get('accept-ranges')).toBe('bytes'); expect(Number(full.headers.get('content-length'))).toBe(size);
    const all = new Uint8Array(await full.arrayBuffer()); expect(all.length).toBe(size);
    const r = await get(path, { headers: { range: 'bytes=100-199' } }); expect(r.status).toBe(206); expect(r.headers.get('content-range')).toBe(`bytes 100-199/${size}`);
    const part = new Uint8Array(await r.arrayBuffer()); expect(part.length).toBe(100); expect(Buffer.compare(part, all.subarray(100, 200))).toBe(0);
    const tail = await get(path, { headers: { range: 'bytes=-50' } }); expect(tail.status).toBe(206); expect(new Uint8Array(await tail.arrayBuffer())).toEqual(all.subarray(size - 50));
    const open = await get(path, { headers: { range: `bytes=${size - 10}-` } }); expect(open.status).toBe(206); expect((await open.arrayBuffer()).byteLength).toBe(10);
    expect((await get(path, { headers: { range: `bytes=${size + 5}-` } })).status).toBe(416);
    const etag = full.headers.get('etag')!; expect((await get(path, { headers: { 'if-none-match': etag } })).status).toBe(304);
    expect(full.headers.get('access-control-allow-origin')).toBe('*');
    expect((await get(path.replace(/[0-9a-f]$/, 'z'))).status).toBe(404);
    expect((await get('/audio/../../etc/passwd.mp3')).status).toBe(404);
  });
  it('searches and paginates', async () => {
    for (let i = 2; i <= 13; i++) { const e = await newEpisode(`Filler ${i}`, { episode_number: i, description: i === 7 ? 'A rare word: zeppelin.' : `Filler number ${i}` }, 60); expect((await publish(e.id, Date.now() - (14 - i) * 3600_000)).status).toBe(200); }
    const p1 = await (await get('/')).text();
    expect((p1.match(/<li><img/g) ?? []).length).toBe(10); expect(p1).toContain('Page 1 of 2'); expect(p1).toContain('rel="next"');
    const p2 = await (await get('/?page=2')).text();
    expect((p2.match(/<li><img/g) ?? []).length).toBe(2); expect(p2).toContain('rel="prev"');
    expect(p1 + p2).toContain('First &amp; Best Episode');
    const s = await (await get('/?q=zeppelin')).text(); expect(s).toContain('Filler 7'); expect((s.match(/<li><img/g) ?? []).length).toBe(1);
    const miss = await (await get('/?q=nonexistentword')).text(); expect(miss).toContain('No episodes match');
    const inj = await (await get(`/?q=${encodeURIComponent('"><script>alert(1)</script>')}`)).text(); expect(inj).not.toContain('<script>alert(1)');
    expect(checkFeedXml(await feed()).episodes).toBe(13);
  });
  it('edits a published episode and keeps its address and guid', async () => {
    const r = await admin(`episodes/${ep.id}`, { method: 'PATCH', json: { title: 'First, Revised', description: 'Updated words.' } }); expect(r.status).toBe(200);
    expect((await admin(`episodes/${ep.id}`, { method: 'PATCH', json: { slug: 'new-address' } })).status).toBe(409);
    expect((await admin(`episodes/${ep.id}`, { method: 'PATCH', json: { episode_number: -3 } })).status).toBe(400);
    const x = await feed(); expect(x).toContain('First, Revised'); expect(x).toContain(`>${ep.guid}</guid>`);
    expect(await (await get(`/episodes/${ep.slug}`)).text()).toContain('Updated words.');
  });
  it('unpublishes, keeps the audio online, and republishes with the same guid and date', async () => {
    const before = (await admin(`episodes/${ep.id}`)).body.episode;
    expect((await admin(`episodes/${ep.id}/unpublish`, { method: 'POST' })).status).toBe(200);
    expect(await feed()).not.toContain(ep.guid); expect((await get(`/episodes/${ep.slug}`)).status).toBe(404);
    expect((await get(`/audio/${ep.audio_key.split('/').pop()}`, { method: 'HEAD' })).status).toBe(200);
    const re = await publish(ep.id); expect(re.status).toBe(200);
    expect(re.body.episode.guid).toBe(before.guid); expect(re.body.episode.published_at).toBe(before.published_at);
  });
  it('archives and deletes only with the right confirmation', async () => {
    const e = await newEpisode('To delete');
    expect((await admin(`episodes/${e.id}`, { method: 'DELETE' })).status).toBe(400);
    expect((await admin(`episodes/${e.id}?confirm=wrong`, { method: 'DELETE' })).status).toBe(400);
    expect((await publish(e.id)).status).toBe(200);
    expect((await admin(`episodes/${e.id}?confirm=${e.slug}`, { method: 'DELETE' })).status).toBe(409); // must unpublish first
    await admin(`episodes/${e.id}/unpublish`, { method: 'POST' });
    const arch = await admin(`episodes/${e.id}/archive`, { method: 'POST' }); expect(arch.body.episode.status).toBe('archived');
    expect((await get(`/episodes/${e.slug}`)).status).toBe(404);
    const audioPath = `/audio/${e.audio_key.split('/').pop()}`;
    const del = await admin(`episodes/${e.id}?confirm=${e.slug}`, { method: 'DELETE' }); expect(del.status).toBe(200);
    expect((await admin(`episodes/${e.id}`)).status).toBe(404);
    expect((await get(audioPath, { method: 'HEAD' })).status).toBe(200); // audio kept unless asked
    const e2 = await newEpisode('Delete with audio'); const p2 = `/audio/${e2.audio_key.split('/').pop()}`;
    expect((await admin(`episodes/${e2.id}?confirm=${e2.slug}&audio=1`, { method: 'DELETE' })).status).toBe(200);
    expect((await get(p2, { method: 'HEAD' })).status).toBe(404);
  });
});

describe('scheduled publishing', () => {
  it('stays hidden until its time, then goes live and is flipped by the cron job', async () => {
    const e = await newEpisode('Scheduled one');
    expect((await admin(`episodes/${e.id}/schedule`, { method: 'POST', json: { when: Date.now() - 1000 } })).status).toBe(400);
    const at = Date.now() + 3000;
    const s = await admin(`episodes/${e.id}/schedule`, { method: 'POST', json: { when: at } });
    expect(s.status).toBe(200); expect(s.body.episode.status).toBe('scheduled');
    expect(await feed()).not.toContain(e.guid); expect((await get(`/episodes/${e.slug}`)).status).toBe(404);
    expect((await admin('overview')).body.scheduled).toBe(1);
    await sleep(3500);
    expect(await feed()).toContain(e.guid); expect((await get(`/episodes/${e.slug}`)).status).toBe(200); // live even before the cron tick
    expect((await admin(`episodes/${e.id}`)).body.episode.status).toBe('scheduled');
    const cron = await get('/__scheduled?cron=*/5+*+*+*+*'); expect(cron.status).toBe(200);
    await sleep(500);
    const after = (await admin(`episodes/${e.id}`)).body.episode; expect(after.status).toBe('published'); expect(after.published_at).toBe(at); expect(after.publish_at).toBeNull();
    expect((await admin('system')).body.last_publish_check).toBeTruthy();
  });
});

describe('distribution, analytics, backup and system status', () => {
  it('shows Apple and Spotify buttons only after the listing addresses are saved', async () => {
    expect(await (await get('/')).text()).not.toContain('Spotify');
    const r = await admin('settings', { method: 'PUT', json: { apple_url: 'https://podcasts.apple.com/gb/podcast/how-to-be/id123', spotify_url: 'https://open.spotify.com/show/abc123', distribution_status: 'approved' } });
    expect(r.status).toBe(200);
    const h = await (await get('/')).text(); expect(h).toContain('https://podcasts.apple.com/gb/podcast/how-to-be/id123'); expect(h).toContain('https://open.spotify.com/show/abc123');
  });
  it('counts audio requests without storing anything personal', async () => {
    await sleep(500);
    const a = (await admin('analytics')).body;
    expect(a.top.length).toBeGreaterThan(0); expect(a.top[0].requests).toBeGreaterThan(0); expect(a.note).toMatch(/not listeners/i);
    expect(JSON.stringify(a)).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
  });
  it('exports and stores backups', async () => {
    const ex = await admin('backup/export'); expect(ex.status).toBe(200); expect(ex.res.headers.get('content-disposition')).toContain('attachment');
    expect(ex.body.episodes.length).toBeGreaterThan(5); expect(ex.body.settings.length).toBeGreaterThan(0);
    const run = await admin('backup/run', { method: 'POST' }); expect(run.status).toBe(200); expect(run.body.key).toMatch(/podcast\/backups\/\d{4}-\d\d-\d\d\.json/);
    const sys = (await admin('system')).body; expect(sys.storage).toBe(true); expect(sys.database).toBe(true); expect(sys.access_configured).toBe(true); expect(sys.backups.length).toBe(1);
    const cron = await get('/__scheduled?cron=0+3+*+*+*'); expect(cron.status).toBe(200);
  });
  it('reports a healthy overview', async () => {
    const o = (await admin('overview')).body;
    expect(o.published).toBeGreaterThan(10); expect(o.feed.ok).toBe(true); expect(o.latest_published).toBeTruthy(); expect(o.audio_bytes).toBeGreaterThan(0);
  });
  it('has no server errors in the log', () => { expect(logs.join('').match(/\[ERROR\][^\n]*/g)?.filter((l) => !/ECONNRESET|aborted/.test(l)) ?? []).toEqual([]); });
});
