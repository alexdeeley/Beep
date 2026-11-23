#!/usr/bin/env node
/*
 * WORD TOWER — worldwide leaderboard server (Node 18+, zero dependencies).
 *
 *   node word-tower-server.js                 # serves ./word-tower.html + API on port 8787
 *   PORT=3000 DATA=/var/lib/wt/scores.json node word-tower-server.js
 *
 * It reads the dictionary, scoring config and core game rules straight out of word-tower.html,
 * so the server always validates with exactly the same rules the game uses.
 *
 * API
 *   GET  /api/top      -> { top: [{ id, nick, score }] }            (Top 10)
 *   POST /api/submit   body { v, nick, score, runId, events[] }     -> { rank, id, top }
 *
 * Anti-cheat (reasonable, not bulletproof — a browser game can never fully trust its client):
 *   - every submitted run is REPLAYED server-side: each word is checked against the dictionary,
 *     minimum length for the stage reached at that moment, no repeats; score, combos, milestones
 *     and lives are recomputed; the claimed score must match exactly
 *   - timing sanity: minimum time per letter, no word slower than the timer, timeouts not early
 *   - run must actually end (lives exhausted); duplicate runIds rejected
 *   - per-IP rate limiting, body size cap, nickname sanitising + small blocklist
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const vm = require('vm');
const crypto = require('crypto');

const PORT = +process.env.PORT || 8787;
const HTML_PATH = process.env.HTML || path.join(__dirname, 'word-tower.html');
const DATA = process.env.DATA || path.join(__dirname, 'word-tower-scores.json');
const ALLOW_ORIGIN = process.env.ALLOW_ORIGIN || '*';     // set to your game's origin in production
const TRUST_PROXY = process.env.TRUST_PROXY === '1';      // honour X-Forwarded-For behind a reverse proxy

/* ---------- load game rules from the HTML ---------- */
const html = fs.readFileSync(HTML_PATH, 'utf8');
const grab = id => { const m = html.match(new RegExp(`<script id="${id}"[^>]*>([\\s\\S]*?)</script>`)); if (!m) throw new Error('missing ' + id); return m[1]; };
const CFG = JSON.parse(grab('wt-config'));
const sandbox = {}; sandbox.globalThis = sandbox;
vm.runInNewContext(grab('wt-core'), sandbox);
const { WTCore } = sandbox;
const Core = WTCore.create(CFG);
const words = zlib.gunzipSync(Buffer.from(grab('wt-dict').trim(), 'base64')).toString('utf8').split('\n');
const DICT = new WTCore.Dictionary(words);
console.log(`Loaded ${words.length} words, config v${CFG.version}`);
// Served copy of the page points its leaderboard at this server automatically.
const servedHtml = html.replace(/"leaderboardUrl":\s*""/, '"leaderboardUrl": "same-origin"');

/* ---------- storage (atomic JSON file; swap for a real DB at scale) ---------- */
let db = { scores: [], runIds: [] };
try { db = JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch (e) {}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { const tmp = DATA + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, DATA); }, 200);
}
const top10 = () => db.scores.slice(0, 10).map(({ id, nick, score }) => ({ id, nick, score }));

/* ---------- rate limiting ---------- */
const buckets = new Map();
function limited(ip, kind, max, windowMs) {
  const k = kind + ':' + ip, now = Date.now();
  const b = buckets.get(k) || { n: 0, t: now };
  if (now - b.t > windowMs) { b.n = 0; b.t = now; }
  b.n++; buckets.set(k, b);
  return b.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now - b.t > 600000) buckets.delete(k); }, 60000).unref();

/* ---------- nickname ---------- */
const BLOCK = ['fuck', 'shit', 'cunt', 'nigg', 'fag', 'rape', 'nazi', 'whore', 'slut', 'bitch', 'dick', 'cock', 'pussy', 'kike', 'spic'];
function cleanNick(s) {
  const n = String(s || '').toUpperCase().replace(/[^A-Z0-9 _\-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);
  if (!n) return null;
  const flat = n.toLowerCase().replace(/0/g, 'o').replace(/[1!]/g, 'i').replace(/3/g, 'e').replace(/[^a-z]/g, '');
  if (BLOCK.some(b => flat.includes(b))) return null;
  return n;
}

/* ---------- HTTP ---------- */
function send(res, code, obj, type = 'application/json') {
  const body = type === 'application/json' ? JSON.stringify(obj) : obj;
  res.writeHead(code, {
    'Content-Type': type + '; charset=utf-8',
    'Access-Control-Allow-Origin': ALLOW_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}
function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const ip = (TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '?';
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'OPTIONS') return send(res, 204, '', 'text/plain');
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/word-tower.html'))
      return send(res, 200, servedHtml, 'text/html');
    if (req.method === 'GET' && url.pathname === '/api/top') {
      if (limited(ip, 'get', 120, 60000)) return send(res, 429, { error: 'rate limited' });
      return send(res, 200, { top: top10() });
    }
    if (req.method === 'POST' && url.pathname === '/api/submit') {
      if (limited(ip, 'post', 6, 60000) || limited(ip, 'postH', 60, 3600000)) return send(res, 429, { error: 'rate limited — try again in a minute' });
      if (!/application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'bad content type' });
      let p;
      try { p = JSON.parse(await readBody(req)); } catch (e) { return send(res, 400, { error: 'bad request' }); }
      if (!p || typeof p !== 'object') return send(res, 400, { error: 'bad request' });
      if (p.v !== CFG.version) return send(res, 409, { error: 'game version mismatch — reload the game' });
      const nick = cleanNick(p.nick);
      if (!nick) return send(res, 400, { error: 'bad nickname' });
      const runId = String(p.runId || '').slice(0, 40);
      if (!/^[a-z0-9\-]{6,40}$/.test(runId)) return send(res, 400, { error: 'bad runId' });
      if (db.runIds.includes(runId)) return send(res, 409, { error: 'run already submitted' });
      const r = Core.replay(p.events, DICT);
      if (!r.ok) return send(res, 422, { error: 'run rejected: ' + r.error });
      if (r.run.score !== p.score) return send(res, 422, { error: `score mismatch (server computed ${r.run.score})` });
      const id = crypto.randomBytes(6).toString('hex');
      db.scores.push({ id, nick, score: r.run.score, words: r.run.words.length, longest: r.run.longest, at: new Date().toISOString() });
      db.scores.sort((a, b) => b.score - a.score || a.at.localeCompare(b.at));
      const rank = db.scores.findIndex(s => s.id === id) + 1;
      db.scores = db.scores.slice(0, 1000);
      db.runIds.push(runId); if (db.runIds.length > 20000) db.runIds = db.runIds.slice(-20000);
      save();
      return send(res, 200, { rank, id, top: top10() });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'server error' });
  }
});

if (require.main === module) server.listen(PORT, () => console.log(`Word Tower on http://localhost:${PORT}  (leaderboard API at /api)`));
module.exports = { server, Core, DICT, cleanNick };
