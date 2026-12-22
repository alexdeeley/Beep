// Usage: node scripts/validate-feed.mjs [feed-url]     (default: https://podcast.deeley.org/feed.xml)
// Fetches a podcast feed and checks it against what Apple Podcasts and Spotify expect, then makes sure every audio
// file is reachable over HTTPS, reports its true size, and supports byte-range requests.
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const url = process.argv[2] || 'https://podcast.deeley.org/feed.xml';
const dir = mkdtempSync(join(tmpdir(), 'feedcheck-'));
await build({ entryPoints: ['src/shared/feedcheck.ts'], bundle: true, platform: 'node', format: 'esm', outfile: join(dir, 'feedcheck.mjs'), logLevel: 'silent' });
const { checkFeedXml } = await import(pathToFileURL(join(dir, 'feedcheck.mjs')).href);
rmSync(dir, { recursive: true, force: true });

const res = await fetch(url, { headers: { 'user-agent': 'feed-validator' } });
const problems = [];
if (!res.ok) { console.error(`Could not fetch ${url}: HTTP ${res.status}`); process.exit(2); }
const ctype = res.headers.get('content-type') ?? '';
if (!/xml/.test(ctype)) problems.push(`Content-Type is "${ctype}", expected an XML type.`);
const rep = checkFeedXml(await res.text());
for (const e of rep.errors) problems.push(e);

const local = /^https?:\/\/(127\.0\.0\.1|localhost)/.test(url);
for (const enc of rep.enclosures) {
  const target = local ? enc.url.replace(/^https?:\/\/[^/]+/, new URL(url).origin) : enc.url;
  try {
    const head = await fetch(target, { method: 'HEAD' });
    if (!head.ok) { problems.push(`Audio ${enc.url}: HTTP ${head.status}`); continue; }
    const len = Number(head.headers.get('content-length'));
    if (len !== enc.length) problems.push(`Audio ${enc.url}: feed says ${enc.length} bytes but the server serves ${len}.`);
    if (head.headers.get('accept-ranges') !== 'bytes') problems.push(`Audio ${enc.url}: byte-range requests are not advertised.`);
    const part = await fetch(target, { headers: { range: 'bytes=0-99' } });
    if (part.status !== 206) problems.push(`Audio ${enc.url}: a Range request returned ${part.status}, expected 206.`);
    await part.arrayBuffer();
  } catch (e) { problems.push(`Audio ${enc.url}: ${e.message}`); }
}

console.log(`${url}\n${rep.episodes} episode(s)`);
for (const w of rep.warnings) console.log(`  suggestion: ${w}`);
for (const p of problems) console.log(`  PROBLEM: ${p}`);
console.log(problems.length ? `\nNOT READY: ${problems.length} problem(s).` : '\nFeed is valid and every audio file checks out.');
process.exit(problems.length ? 1 : 0);
