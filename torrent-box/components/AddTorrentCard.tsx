'use client';
import { useRef, useState } from 'react';
import { parseMagnet } from '@/lib/magnet';
import { apiFetch, ClientError, postJson, useClientFlag } from '@/lib/client';
import { BigButton } from './BigButton';

export function AddTorrentCard({ onAdded }: { onAdded: (hash: string) => void }) {
  const [magnet, setMagnet] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'file' | 'magnet'>(null);
  const canPaste = useClientFlag(() => !!navigator.clipboard?.readText);
  const fileRef = useRef<HTMLInputElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);

  async function pickFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > 10 * 1024 * 1024) return setError('That file is too big to be a .torrent file (the limit is 10 MB).');
    setBusy('file');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await apiFetch<{ hash: string }>('/api/torrents', { method: 'POST', body: fd });
      onAdded(r.hash);
    } catch (e) {
      setError(e instanceof ClientError ? e.message : 'Could not add that file.');
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function addMagnet() {
    setError(null);
    const value = fieldRef.current?.value ?? magnet; // the live field value, in case the page was typed into before it finished loading
    const parsed = parseMagnet(value);
    if (!parsed.ok) { setError(parsed.error); fieldRef.current?.focus(); return; }
    setBusy('magnet');
    try {
      const r = await postJson<{ hash: string }>('/api/torrents', { magnet: value.trim() });
      setMagnet('');
      onAdded(r.hash);
    } catch (e) {
      setError(e instanceof ClientError ? e.message : 'Could not add that link.');
    } finally {
      setBusy(null);
    }
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) { setMagnet(text.trim()); setError(null); }
      else setError('Your clipboard is empty.');
    } catch {
      setError('Couldn’t read the clipboard. Press and hold in the box, then choose Paste.');
      fieldRef.current?.focus();
    }
  }

  return (
    <section className="card" aria-labelledby="add-title">
      <div className="stack" style={{ gap: 6 }}>
        <h2 id="add-title" className="label">Add torrent</h2>
        <p className="lead">Upload a .torrent file or paste a magnet link.</p>
      </div>
      <input ref={fileRef} type="file" accept=".torrent,application/x-bittorrent" className="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={(e) => pickFile(e.target.files?.[0])} />
      <BigButton variant="primary" huge onClick={() => fileRef.current?.click()} disabled={busy !== null}>
        {busy === 'file' ? 'Uploading…' : '＋ Choose torrent file'}
      </BigButton>
      <div className="divider" aria-hidden="true">or paste magnet link</div>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void addMagnet(); }} noValidate>
        <label htmlFor="magnet" className="visually-hidden">Magnet link</label>
        <input
          id="magnet" ref={fieldRef} className="field" type="text" inputMode="url" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false}
          placeholder="magnet:?xt=urn:btih:…" value={magnet} aria-invalid={error ? true : undefined} aria-describedby={error ? 'add-error' : undefined}
          onChange={(e) => { setMagnet(e.target.value); if (error) setError(null); }}
        />
        <div className={canPaste ? 'btn-row' : 'btn-row single'}>
          {canPaste && <BigButton onClick={paste} disabled={busy !== null}>Paste</BigButton>}
          <BigButton variant="primary" type="submit" disabled={busy !== null}>{busy === 'magnet' ? 'Adding…' : 'Add'}</BigButton>
        </div>
      </form>
      {error && <p id="add-error" role="alert" className="error-text">{error}</p>}
    </section>
  );
}
