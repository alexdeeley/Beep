// Finds or creates the Cloudflare resources this app needs, and writes the D1 id into wrangler.jsonc.
// Runs in the deploy workflow (needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID) and is safe to run again.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const DB = 'podcast-db', BUCKET = 'podcast-media';
const wr = (...args) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// R2 bucket
let buckets = '';
try { buckets = wr('r2', 'bucket', 'list'); } catch (e) { console.error(e.stderr || e.message); process.exit(1); }
if (!new RegExp(`name:\\s+${BUCKET}\\b`).test(buckets)) { console.log(`creating R2 bucket ${BUCKET}`); wr('r2', 'bucket', 'create', BUCKET); } else console.log(`R2 bucket ${BUCKET} exists`);

// D1 database
const list = JSON.parse(wr('d1', 'list', '--json'));
let db = list.find((d) => d.name === DB);
if (!db) { console.log(`creating D1 database ${DB}`); wr('d1', 'create', DB); db = JSON.parse(wr('d1', 'list', '--json')).find((d) => d.name === DB); }
if (!db) { console.error('could not find or create the D1 database'); process.exit(1); }
console.log(`D1 database ${DB}: ${db.uuid}`);

const cfg = readFileSync('wrangler.jsonc', 'utf8');
const next = cfg.replace(/("database_id":\s*")[^"]*(")/, `$1${db.uuid}$2`);
if (next !== cfg) writeFileSync('wrangler.jsonc', next);
