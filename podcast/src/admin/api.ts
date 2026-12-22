export class ApiError extends Error { constructor(public status: number, message: string, public body?: any) { super(message); } }

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) { headers.set('content-type', 'application/json'); body = JSON.stringify(init.json); }
  const res = await fetch(`/api/admin/${path}`, { ...init, headers, body, credentials: 'same-origin' });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = data?.error ?? (res.status === 401 ? 'Your session ended. Reload the page to sign in again.' : `Request failed (${res.status}).`);
    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

export interface Part { n: number }
export interface UploadProgress { loaded: number; total: number; speed: number; part: number; parts: number; retry?: number }
export interface UploadResult { id: string; duration: number; size: number; filename: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const keyOf = (f: File) => `upload:${f.name}:${f.size}:${f.lastModified}`;
const mem = (k: string, v?: string | null) => { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } return null; };

function putPart(id: string, n: number, blob: Blob, onBytes: (loaded: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', `/api/admin/uploads/${id}/parts/${n}`);
    x.upload.onprogress = (e) => onBytes(e.loaded);
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new ApiError(x.status, (() => { try { return JSON.parse(x.responseText).error; } catch { return `Part ${n} failed (${x.status}).`; } })())));
    x.onerror = () => reject(new Error('The connection dropped.'));
    x.ontimeout = () => reject(new Error('The connection timed out.'));
    signal.addEventListener('abort', () => { x.abort(); reject(new DOMException('Cancelled', 'AbortError')); });
    x.timeout = 5 * 60_000;
    x.send(blob);
  });
}

/** Uploads an MP3 in 8 MB parts, three at a time, retrying each part and resuming an interrupted upload of the same file. */
export async function uploadMp3(file: File, onProgress: (p: UploadProgress) => void, signal: AbortSignal): Promise<UploadResult> {
  let info: { id: string; partSize: number; totalParts: number; parts: number[] } | null = null;
  const saved = mem(keyOf(file));
  if (saved) { try { const s = await api(`uploads/${saved}`); if (s.status === 'uploading') info = { id: saved, partSize: s.partSize, totalParts: s.totalParts, parts: s.parts }; } catch { /* start fresh */ } }
  if (!info) { const c = await api('uploads', { method: 'POST', json: { filename: file.name, size: file.size, contentType: file.type || 'audio/mpeg' } }); info = { id: c.id, partSize: c.partSize, totalParts: c.totalParts, parts: [] }; mem(keyOf(file), info.id); }
  const { id, partSize, totalParts } = info;
  const done = new Set(info.parts);
  const inflight = new Map<number, number>();
  const started = Date.now(); let startBytes = 0; for (const n of done) startBytes += n < totalParts ? partSize : file.size - partSize * (totalParts - 1);
  const sizeOf = (n: number) => (n < totalParts ? partSize : file.size - partSize * (totalParts - 1));
  const report = (retry?: number) => {
    let loaded = 0; for (const n of done) loaded += sizeOf(n); for (const v of inflight.values()) loaded += v;
    const secs = (Date.now() - started) / 1000;
    onProgress({ loaded: Math.min(loaded, file.size), total: file.size, speed: secs > 1 ? (loaded - startBytes) / secs : 0, part: done.size, parts: totalParts, retry });
  };
  report();
  const queue: number[] = []; for (let n = 1; n <= totalParts; n++) if (!done.has(n)) queue.push(n);
  let failure: unknown = null;
  const worker = async () => {
    while (queue.length && !failure) {
      const n = queue.shift()!;
      const blob = file.slice((n - 1) * partSize, (n - 1) * partSize + sizeOf(n));
      for (let attempt = 0; ; attempt++) {
        try { await putPart(id, n, blob, (l) => { inflight.set(n, l); report(); }, signal); break; }
        catch (e) {
          inflight.delete(n);
          if ((e as Error).name === 'AbortError' || (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429)) { failure = e; return; }
          if (attempt >= 5) { failure = e; return; }
          report(attempt + 1); await sleep(Math.min(1000 * 2 ** attempt, 15000));
        }
      }
      inflight.delete(n); done.add(n); report();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (failure) throw failure;
  const r = await api<UploadResult>(`uploads/${id}/complete`, { method: 'POST' });
  mem(keyOf(file), null);
  return r;
}

const loadImage = (file: File): Promise<ImageBitmap | HTMLImageElement> => ('createImageBitmap' in window ? createImageBitmap(file) : new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That image could not be read.')); i.src = URL.createObjectURL(file); }));
const toJpeg = (src: ImageBitmap | HTMLImageElement, px: number): Promise<Blob> => new Promise((res, rej) => {
  const c = document.createElement('canvas'); c.width = c.height = px;
  const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.fillStyle = '#000'; g.fillRect(0, 0, px, px); g.drawImage(src, 0, 0, px, px);
  c.toBlob((b) => (b ? res(b) : rej(new Error('Could not prepare the image.'))), 'image/jpeg', 0.9);
});

/** Checks the image is square and big enough, makes the web sizes in the browser, and keeps the original untouched. */
export async function uploadArtwork(file: File): Promise<{ artwork_id: string; url: string }> {
  if (!/^image\/(jpeg|png)$/.test(file.type)) throw new Error('Artwork must be a JPEG or PNG image.');
  const img = await loadImage(file);
  const w = (img as ImageBitmap).width, h = (img as ImageBitmap).height;
  if (w !== h) throw new Error(`Artwork must be square. This image is ${w} × ${h}.`);
  if (w < 1400) throw new Error(`Artwork must be at least 1400 × 1400 pixels. This one is ${w}. Aim for 3000 × 3000.`);
  const fd = new FormData();
  fd.set('original', file); fd.set('feed', await toJpeg(img, Math.min(3000, w)), 'feed.jpg'); fd.set('w600', await toJpeg(img, 600), '600.jpg'); fd.set('w300', await toJpeg(img, 300), '300.jpg');
  return api('artwork', { method: 'PUT', body: fd });
}
