import { CATEGORY, type Config } from './config';
import type { Download, DownloadFile } from './types';

// A small typed client over the qBittorrent Web API v2.

export type QbitErrorCode = 'ENGINE_OFFLINE' | 'ENGINE_AUTH' | 'ENGINE_REJECTED' | 'ENGINE_ERROR';

export class QbitError extends Error {
  constructor(public readonly code: QbitErrorCode, message: string) {
    super(message);
    this.name = 'QbitError';
  }
}

/** The fields of /torrents/info that the app uses. */
export type QbTorrent = {
  hash: string;
  name: string;
  state: string;
  progress: number;
  size: number;
  total_size?: number;
  completed: number;
  dlspeed: number;
  eta: number;
  num_seeds: number;
  num_leechs: number;
  added_on: number;
  completion_on: number;
  category: string;
  save_path: string;
  content_path?: string;
};

export type QbFile = { index: number; name: string; size: number; progress: number };

const TIMEOUT_MS = 5000;

export type QbitOptions = { baseUrl: string; username: string; password: string; fetchImpl?: typeof fetch; timeoutMs?: number };

export class QbitClient {
  private sid: string | null = null;
  private loginPromise: Promise<void> | null = null;
  private apiVersion: [number, number] | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;

  constructor(private readonly opts: QbitOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  static fromConfig(cfg: Config): QbitClient {
    return new QbitClient({ baseUrl: cfg.qbitUrl, username: cfg.qbitUsername, password: cfg.qbitPassword });
  }

  // ---- low level ----------------------------------------------------------
  private async send(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Referer', `${this.baseUrl}/`); // qBittorrent's CSRF protection wants these to match its own host
    headers.set('Origin', this.baseUrl);
    if (this.sid) headers.set('Cookie', `SID=${this.sid}`);
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(this.opts.timeoutMs ?? TIMEOUT_MS) });
    } catch {
      throw new QbitError('ENGINE_OFFLINE', 'The download engine can’t be reached right now.');
    }
  }

  /** Logs in once, however many callers ask at the same time. */
  private login(): Promise<void> {
    if (!this.loginPromise) {
      this.loginPromise = (async () => {
        this.sid = null;
        const res = await this.send('/api/v2/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ username: this.opts.username, password: this.opts.password }),
        });
        const text = (await res.text()).trim();
        if (!res.ok || text !== 'Ok.') {
          throw new QbitError('ENGINE_AUTH', 'The app could not sign in to the download engine. Check QBIT_USERNAME and QBIT_PASSWORD.');
        }
        const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') ?? ''];
        const sid = cookies.map((c) => /(?:^|[;,\s])SID=([^;,\s]+)/.exec(c)?.[1]).find(Boolean);
        if (!sid) throw new QbitError('ENGINE_AUTH', 'The download engine did not start a session.');
        this.sid = sid;
      })().finally(() => { this.loginPromise = null; });
    }
    return this.loginPromise;
  }

  /** Authenticated request. On a 403 it logs in again once and retries. `build` is called per attempt so bodies are never reused. */
  private async request(path: string, build: () => RequestInit = () => ({})): Promise<Response> {
    if (!this.sid) await this.login();
    let res = await this.send(path, build());
    if (res.status === 403) {
      await this.login();
      res = await this.send(path, build());
    }
    if (res.status === 403) throw new QbitError('ENGINE_AUTH', 'The download engine refused the app’s login.');
    return res;
  }

  private async ok(path: string, build?: () => RequestInit): Promise<string> {
    const res = await this.request(path, build);
    const text = await res.text();
    if (!res.ok) throw new QbitError('ENGINE_ERROR', `The download engine returned an error (${res.status}).`);
    return text;
  }

  private form = (data: Record<string, string>) => (): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(data),
  });

  // ---- version ------------------------------------------------------------
  async webApiVersion(): Promise<string> {
    const v = (await this.ok('/api/v2/app/webapiVersion')).trim();
    const m = /^(\d+)\.(\d+)/.exec(v);
    if (m) this.apiVersion = [Number(m[1]), Number(m[2])];
    return v;
  }

  async appVersion(): Promise<string> { return (await this.ok('/api/v2/app/version')).trim(); }

  /** qBittorrent 5.x (Web API 2.11+) renamed pause/resume to stop/start. */
  private async usesStopStart(): Promise<boolean> {
    if (!this.apiVersion) await this.webApiVersion();
    const [maj, min] = this.apiVersion ?? [2, 0];
    return maj > 2 || (maj === 2 && min >= 11);
  }

  // ---- torrents -----------------------------------------------------------
  async list(): Promise<QbTorrent[]> {
    const text = await this.ok(`/api/v2/torrents/info?category=${encodeURIComponent(CATEGORY)}`);
    return JSON.parse(text) as QbTorrent[];
  }

  /** Returns the torrent only if it belongs to the app's category. */
  async get(hash: string): Promise<QbTorrent | null> {
    const text = await this.ok(`/api/v2/torrents/info?hashes=${encodeURIComponent(hash)}`);
    const all = JSON.parse(text) as QbTorrent[];
    return all.find((t) => t.category === CATEGORY) ?? null;
  }

  async files(hash: string): Promise<QbFile[]> {
    const text = await this.ok(`/api/v2/torrents/files?hash=${encodeURIComponent(hash)}`);
    return (JSON.parse(text) as Array<{ index?: number; name: string; size: number; progress: number }>).map((f, i) => ({
      index: f.index ?? i,
      name: f.name,
      size: f.size,
      progress: f.progress,
    }));
  }

  async ensureCategory(savePath: string): Promise<void> {
    const res = await this.request('/api/v2/torrents/createCategory', this.form({ category: CATEGORY, savePath }));
    await res.text();
    if (res.status === 409) {
      // already exists: make sure its save path is right
      await this.request('/api/v2/torrents/editCategory', this.form({ category: CATEGORY, savePath })).then((r) => r.text());
    }
  }

  private async add(fields: { urls?: string; file?: { data: Buffer; name: string } }, savePath: string): Promise<void> {
    const text = await this.ok('/api/v2/torrents/add', () => {
      const fd = new FormData();
      if (fields.urls) fd.append('urls', fields.urls);
      if (fields.file) fd.append('torrents', new Blob([new Uint8Array(fields.file.data)], { type: 'application/x-bittorrent' }), fields.file.name);
      fd.append('category', CATEGORY);
      fd.append('savepath', savePath);
      fd.append('paused', 'false');
      fd.append('stopped', 'false');
      fd.append('autoTMM', 'false');
      return { method: 'POST', body: fd };
    });
    if (text.trim() !== 'Ok.') throw new QbitError('ENGINE_REJECTED', 'The download engine did not accept that. It may already be in your list, or the file may be damaged.');
  }
  addMagnet(magnet: string, savePath: string): Promise<void> { return this.add({ urls: magnet }, savePath); }
  addFile(data: Buffer, name: string, savePath: string): Promise<void> { return this.add({ file: { data, name } }, savePath); }

  async pause(hash: string): Promise<void> {
    const path = (await this.usesStopStart()) ? '/api/v2/torrents/stop' : '/api/v2/torrents/pause';
    await this.ok(path, this.form({ hashes: hash }));
  }
  async resume(hash: string): Promise<void> {
    const path = (await this.usesStopStart()) ? '/api/v2/torrents/start' : '/api/v2/torrents/resume';
    await this.ok(path, this.form({ hashes: hash }));
  }
  async remove(hash: string): Promise<void> {
    await this.ok('/api/v2/torrents/delete', this.form({ hashes: hash, deleteFiles: 'true' }));
  }

  async setPreferences(prefs: Record<string, unknown>): Promise<void> {
    await this.ok('/api/v2/app/setPreferences', this.form({ json: JSON.stringify(prefs) }));
  }
  async preferences(): Promise<Record<string, unknown>> {
    return JSON.parse(await this.ok('/api/v2/app/preferences')) as Record<string, unknown>;
  }
}

// ---- state mapping ----------------------------------------------------------

const ERROR_STATES = new Set(['error', 'missingFiles']);
const METADATA_STATES = new Set(['metaDL', 'forcedMetaDL']);
const QUEUED_STATES = new Set(['queuedDL', 'queuedUP']);
const PAUSED_STATES = new Set(['pausedDL', 'stoppedDL', 'pausedUP', 'stoppedUP']);
const STALLED_STATES = new Set(['stalledDL']);

export type Mapped = { state: Download['state']; message?: string };

/** The one place qBittorrent's states become the app's states. */
export function mapState(t: Pick<QbTorrent, 'state' | 'progress'>): Mapped {
  const s = t.state;
  if (ERROR_STATES.has(s)) {
    return { state: 'error', message: s === 'missingFiles' ? 'The files went missing from the server. Cancel this and add it again.' : 'The download engine reported an error. Try again, or cancel and re-add it.' };
  }
  if (t.progress >= 1) return { state: 'complete' };
  if (METADATA_STATES.has(s)) return { state: 'metadata' };
  if (QUEUED_STATES.has(s)) return { state: 'queued' };
  if (PAUSED_STATES.has(s)) return { state: 'paused' };
  if (STALLED_STATES.has(s)) return { state: 'stalled', message: 'No peers found yet. It may start on its own, or you can cancel it.' };
  return { state: 'downloading' }; // downloading, forcedDL, allocating, checking*, moving, unknown
}

export function toDownload(t: QbTorrent, opts: { retentionMs: number }): Download {
  const mapped = mapState(t);
  const size = t.size > 0 ? t.size : (t.total_size ?? 0);
  const completedMs = t.completion_on > 0 ? t.completion_on * 1000 : null;
  const addedMs = t.added_on > 0 ? t.added_on * 1000 : Date.now();
  const completedAt = mapped.state === 'complete' ? completedMs ?? addedMs : null;
  const eta = t.eta >= 8640000 || t.eta < 0 ? null : t.eta;
  return {
    hash: t.hash,
    name: t.name && t.name.toLowerCase() !== t.hash.toLowerCase() ? t.name : '',
    state: mapped.state,
    progress: Math.max(0, Math.min(1, t.progress)),
    sizeBytes: size,
    doneBytes: Math.max(0, t.completed ?? 0),
    speedBps: mapped.state === 'downloading' ? Math.max(0, t.dlspeed) : 0,
    etaSeconds: mapped.state === 'downloading' ? eta : null,
    peers: (t.num_seeds ?? 0) + (t.num_leechs ?? 0),
    addedAt: new Date(addedMs).toISOString(),
    completedAt: completedAt ? new Date(completedAt).toISOString() : null,
    deletesAt: completedAt ? new Date(completedAt + opts.retentionMs).toISOString() : null,
    ...(mapped.message ? { message: mapped.message } : {}),
  };
}

export const toFiles = (files: QbFile[]): DownloadFile[] => files.map((f) => ({ index: f.index, name: f.name, sizeBytes: f.size }));
