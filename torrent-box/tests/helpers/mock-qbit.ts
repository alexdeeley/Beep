// A small fake qBittorrent Web API v2 server for tests and local development.
// It models: login/SID cookies, the 403 path, both pause/resume API generations, categories, magnets that need metadata first,
// progress over time, and it writes real files into the downloads folder when a torrent finishes (so /dl can stream them).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { parseMagnet } from '../../lib/magnet';
import { parseTorrentFile } from '../../lib/bencode';

export type MockTorrent = {
  hash: string; name: string; category: string; save_path: string;
  size: number; progress: number; paused: boolean; addedAt: number; metaUntil: number;
  files: { name: string; size: number }[];
  completedAt: number | null; stalled: boolean; errored: boolean;
};

export type MockOptions = {
  downloadsDir: string;
  apiVersion?: string;        // "2.11.2" (qBittorrent 5) or "2.8.3" (4.x)
  password?: string;
  metadataMs?: number;        // how long a magnet takes to get its metadata
  bytesPerSecond?: number;    // simulated speed (of the torrent's size)
  magnetSize?: number;        // size a magnet turns out to have
  magnetFiles?: { name: string; size: number }[];
  port?: number;
  maxActive?: number;
};

export class MockQbit {
  torrents = new Map<string, MockTorrent>();
  sessions = new Set<string>();
  calls: { method: string; path: string }[] = [];
  server!: http.Server;
  port = 0;
  forceNextRequestsForbidden = 0; // simulate an expired session: next N authenticated requests get 403
  opts: Required<Omit<MockOptions, 'magnetFiles'>> & { magnetFiles: { name: string; size: number }[] };
  private tick?: NodeJS.Timeout;
  loginCount = 0;

  constructor(opts: MockOptions) {
    this.opts = {
      apiVersion: '2.11.2', password: 'qbit-secret-pass', metadataMs: 1500, bytesPerSecond: 8 * 1024 * 1024, magnetSize: 64 * 1024 * 1024,
      magnetFiles: [{ name: 'Sample Linux ISO/linux.iso', size: 64 * 1024 * 1024 }], port: 0, maxActive: 3, ...opts,
    };
  }

  /** Web API 2.11+ is qBittorrent 5.x (stop/start instead of pause/resume). Numeric compare: '2.8' < '2.11'. */
  isV5(): boolean { const [a = 0, b = 0] = this.opts.apiVersion.split('.').map(Number); return a > 2 || (a === 2 && b >= 11); }

  get url() { return `http://127.0.0.1:${this.port}`; }

  async start(): Promise<this> {
    this.server = http.createServer((req, res) => { void this.handle(req, res); });
    await new Promise<void>((r) => this.server.listen(this.opts.port, '127.0.0.1', r));
    this.port = (this.server.address() as AddressInfo).port;
    this.tick = setInterval(() => this.advance(250), 250);
    return this;
  }
  async stop(): Promise<void> {
    if (this.tick) clearInterval(this.tick);
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  /** Move simulated time forward. */
  advance(ms: number): void {
    const now = Date.now();
    const downloading = [...this.torrents.values()].filter((t) => t.progress < 1 && !t.paused && !t.errored && now >= t.metaUntil);
    downloading.slice(0, this.opts.maxActive).forEach((t) => {
      if (t.stalled) return;
      t.progress = Math.min(1, t.progress + (this.opts.bytesPerSecond * ms / 1000) / Math.max(1, t.size));
      if (t.progress >= 1) this.finish(t);
    });
  }

  private finish(t: MockTorrent) {
    t.progress = 1; t.completedAt = Date.now();
    for (const f of t.files) {
      const p = path.join(t.save_path, f.name);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      // sparse-ish file with recognisable content: byte i = i % 251
      const fd = fs.openSync(p, 'w');
      const chunk = Buffer.alloc(Math.min(f.size, 1 << 20));
      for (let i = 0; i < chunk.length; i++) chunk[i] = i % 251;
      for (let off = 0; off < f.size; off += chunk.length) fs.writeSync(fd, chunk, 0, Math.min(chunk.length, f.size - off));
      fs.closeSync(fd);
    }
  }

  /** Add a finished torrent directly (for download tests). */
  addComplete(opts: { hash: string; name: string; files: { name: string; size: number }[]; completedAgoMs?: number }): MockTorrent {
    const t: MockTorrent = {
      hash: opts.hash, name: opts.name, category: 'torrentbox', save_path: path.join(this.opts.downloadsDir, 'torrentbox'),
      size: opts.files.reduce((n, f) => n + f.size, 0), progress: 0, paused: false, addedAt: Date.now() - (opts.completedAgoMs ?? 0) - 1000,
      metaUntil: 0, files: opts.files, completedAt: null, stalled: false, errored: false,
    };
    this.torrents.set(t.hash, t);
    this.finish(t);
    t.completedAt = Date.now() - (opts.completedAgoMs ?? 0);
    return t;
  }

  private stateOf(t: MockTorrent): string {
    if (t.errored) return 'error';
    if (t.progress >= 1) return t.paused ? 'stoppedUP' : 'uploading';
    if (Date.now() < t.metaUntil) return 'metaDL';
    if (t.paused) return this.isV5() ? 'stoppedDL' : 'pausedDL';
    if (t.stalled) return 'stalledDL';
    const active = [...this.torrents.values()].filter((x) => x.progress < 1 && !x.paused && Date.now() >= x.metaUntil);
    if (active.indexOf(t) >= this.opts.maxActive) return 'queuedDL';
    return 'downloading';
  }

  private json(t: MockTorrent) {
    const state = this.stateOf(t);
    const speed = state === 'downloading' ? this.opts.bytesPerSecond : 0;
    return {
      hash: t.hash, name: t.name, state, progress: t.progress, size: Date.now() < t.metaUntil ? 0 : t.size, total_size: t.size,
      completed: Math.floor(t.size * t.progress), dlspeed: speed,
      eta: speed ? Math.ceil((t.size * (1 - t.progress)) / speed) : 8640000, num_seeds: speed ? 4 : 0, num_leechs: speed ? 2 : 0,
      added_on: Math.floor(t.addedAt / 1000), completion_on: t.completedAt ? Math.floor(t.completedAt / 1000) : -1,
      category: t.category, save_path: t.save_path, content_path: path.join(t.save_path, t.files[0]?.name.split('/')[0] ?? t.name),
    };
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.url);
    this.calls.push({ method: req.method ?? 'GET', path: url.pathname });
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const send = (status: number, text: string, headers: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'text/plain', ...headers }); res.end(text); };
    const sendJson = (v: unknown) => send(200, JSON.stringify(v), { 'content-type': 'application/json' });
    const form = () => new URLSearchParams(body.toString('utf8'));

    // Test control surface (not part of qBittorrent): lets end-to-end tests drive the simulation from another process.
    if (url.pathname.startsWith('/__mock/')) {
      const data = body.length ? (JSON.parse(body.toString('utf8')) as Record<string, unknown>) : {};
      switch (url.pathname) {
        case '/__mock/addComplete': this.addComplete(data as Parameters<MockQbit['addComplete']>[0]); return send(200, 'ok');
        case '/__mock/stall': { const t = this.torrents.get(String(data.hash)); if (t) t.stalled = Boolean(data.on); return send(200, 'ok'); }
        case '/__mock/reset': {
          for (const t of this.torrents.values()) for (const f of t.files) fs.rmSync(path.join(t.save_path, f.name.split('/')[0]!), { recursive: true, force: true });
          this.torrents.clear(); this.sessions.clear(); return send(200, 'ok');
        }
        case '/__mock/config': Object.assign(this.opts, data); return send(200, 'ok');
        default: return send(404, 'no such control');
      }
    }

    // CSRF protection like the real thing: Referer/Origin must be present and match the host
    const origin = req.headers.origin ?? '';
    const referer = req.headers.referer ?? '';
    if (origin && origin !== this.url) return send(401, 'Unauthorized');
    if (referer && !referer.startsWith(this.url)) return send(401, 'Unauthorized');

    if (url.pathname === '/api/v2/auth/login') {
      this.loginCount++;
      const f = form();
      if (f.get('password') !== this.opts.password) return send(200, 'Fails.');
      const sid = `sid${Math.random().toString(36).slice(2)}`;
      this.sessions.add(sid);
      return send(200, 'Ok.', { 'set-cookie': `SID=${sid}; HttpOnly; path=/` });
    }
    const sid = /SID=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    if (!sid || !this.sessions.has(sid)) return send(403, 'Forbidden');
    if (this.forceNextRequestsForbidden > 0) { this.forceNextRequestsForbidden--; this.sessions.delete(sid); return send(403, 'Forbidden'); }

    const p = url.pathname.replace('/api/v2', '');
    const v5 = this.isV5();
    switch (p) {
      case '/app/webapiVersion': return send(200, this.opts.apiVersion);
      case '/app/version': return send(200, v5 ? 'v5.0.2' : 'v4.6.5');
      case '/app/preferences': return sendJson({});
      case '/app/setPreferences': return send(200, '');
      case '/torrents/createCategory': return send(200, '');
      case '/torrents/editCategory': return send(200, '');
      case '/torrents/info': {
        const cat = url.searchParams.get('category');
        const hashes = url.searchParams.get('hashes')?.split('|');
        return sendJson([...this.torrents.values()].filter((t) => (!cat || t.category === cat) && (!hashes || hashes.includes(t.hash))).map((t) => this.json(t)));
      }
      case '/torrents/files': {
        const t = this.torrents.get(url.searchParams.get('hash') ?? '');
        if (!t) return send(404, 'Not Found');
        return sendJson(t.files.map((f, i) => ({ index: i, name: f.name, size: f.size, progress: t.progress, priority: 1 })));
      }
      case '/torrents/add': {
        const fd = await new Response(body, { headers: { 'content-type': req.headers['content-type'] ?? '' } }).formData();
        const category = String(fd.get('category') ?? '');
        const save = String(fd.get('savepath') ?? path.join(this.opts.downloadsDir, 'torrentbox'));
        const urls = fd.get('urls');
        const file = fd.get('torrents');
        let t: MockTorrent | null = null;
        if (typeof urls === 'string') {
          const m = parseMagnet(urls);
          if (!m.ok) return send(200, 'Fails.');
          t = { hash: m.hash, name: m.name ?? m.hash, category, save_path: save, size: this.opts.magnetSize, progress: 0, paused: false, addedAt: Date.now(),
            metaUntil: Date.now() + this.opts.metadataMs, files: this.opts.magnetFiles, completedAt: null, stalled: false, errored: false };
        } else if (file instanceof File) {
          try {
            const parsed = parseTorrentFile(Buffer.from(await file.arrayBuffer()));
            t = { hash: parsed.hash, name: parsed.name, category, save_path: save, size: parsed.sizeBytes, progress: 0, paused: false, addedAt: Date.now(), metaUntil: 0,
              files: [{ name: parsed.name, size: parsed.sizeBytes }], completedAt: null, stalled: false, errored: false };
          } catch { return send(200, 'Fails.'); }
        }
        if (!t || this.torrents.has(t.hash)) return send(200, 'Fails.');
        this.torrents.set(t.hash, t);
        return send(200, 'Ok.');
      }
      case '/torrents/delete': {
        const f = form();
        for (const h of (f.get('hashes') ?? '').split('|')) {
          const t = this.torrents.get(h);
          if (!t) continue;
          this.torrents.delete(h);
          if (f.get('deleteFiles') === 'true' && t.progress >= 1) for (const file of t.files) fs.rmSync(path.join(t.save_path, file.name.split('/')[0]!), { recursive: true, force: true });
        }
        return send(200, '');
      }
      case '/torrents/pause': case '/torrents/stop': case '/torrents/resume': case '/torrents/start': {
        const isPause = p.endsWith('pause') || p.endsWith('stop');
        // the wrong generation's path does not exist
        if ((v5 && (p.endsWith('pause') || p.endsWith('resume'))) || (!v5 && (p.endsWith('stop') || p.endsWith('start')))) return send(404, 'Not Found');
        for (const h of (form().get('hashes') ?? '').split('|')) { const t = this.torrents.get(h); if (t) { t.paused = isPause; if (!isPause) { t.errored = false; t.stalled = false; } } }
        return send(200, '');
      }
      default: return send(404, 'Not Found');
    }
  }
}
