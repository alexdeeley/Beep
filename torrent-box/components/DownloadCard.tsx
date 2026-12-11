'use client';
import { useState } from 'react';
import useSWR from 'swr';
import type { Download } from '@/lib/types';
import { apiFetch, ClientError, isStandalone, postJson } from '@/lib/client';
import { formatBytes, formatDeletesIn, formatEta, formatPercent, formatSpeed } from '@/lib/format';
import { BigButton } from './BigButton';
import { ProgressBar } from './ProgressBar';

type Props = {
  d: Download;
  busy: boolean;
  onPause: (hash: string) => void;
  onResume: (hash: string) => void;
  onCancel: (d: Download) => void;
  onRemove: (d: Download) => void;
};

export function DownloadCard({ d, busy, onPause, onResume, onCancel, onRemove }: Props) {
  const title = d.state === 'metadata' ? 'Getting file info…' : d.name || 'Getting file info…';

  if (d.state === 'complete') return <CompleteCard d={d} busy={busy} onRemove={onRemove} />;

  const bar = (
    <ProgressBar
      value={d.progress}
      label={`Progress for ${title}`}
      paused={d.state === 'paused' || d.state === 'queued'}
      indeterminate={d.state === 'metadata'}
    />
  );
  const label = d.state === 'paused' ? 'Paused' : d.state === 'queued' ? 'Queued' : d.state === 'stalled' ? 'Waiting for peers' : d.state === 'error' ? 'Problem' : d.state === 'metadata' ? 'Starting' : 'Downloading';

  return (
    <article className="card" id={`dl-${d.hash}`} aria-label={title}>
      <div className="stack" style={{ gap: 6 }}>
        <p className="label">{label}</p>
        <h3 className="title">{title}</h3>
        {d.state === 'metadata' && d.name && <p className="small">{d.name}</p>}
      </div>
      {bar}
      {d.state !== 'metadata' && (
        <div className="row">
          <span className="big-number" aria-label={`${formatPercent(d.progress)} done`}>{formatPercent(d.progress)}</span>
          {d.state === 'downloading' && <span className="stat">{formatSpeed(d.speedBps)}</span>}
        </div>
      )}
      {d.state === 'downloading' && <p className="lead">{formatEta(d.etaSeconds)}</p>}
      {d.message && <p className={d.state === 'error' ? 'error-text' : 'lead'}>{d.message}</p>}
      {d.state === 'metadata' && <p className="lead">Looking for the file list. This can take a minute.</p>}
      {d.state !== 'metadata' && (
        <p className="small">
          {formatBytes(d.doneBytes)} of {formatBytes(d.sizeBytes)} · {d.peers} {d.peers === 1 ? 'peer' : 'peers'}
        </p>
      )}
      <div className="btn-row">
        {d.state === 'downloading' && <BigButton onClick={() => onPause(d.hash)} disabled={busy}>Pause</BigButton>}
        {(d.state === 'paused' || d.state === 'queued') && <BigButton variant="primary" onClick={() => onResume(d.hash)} disabled={busy}>Resume</BigButton>}
        {(d.state === 'stalled' || d.state === 'error') && <BigButton variant="primary" onClick={() => onResume(d.hash)} disabled={busy}>Retry</BigButton>}
        <BigButton variant="danger" onClick={() => onCancel(d)} disabled={busy} className={d.state === 'metadata' ? 'span-all' : ''}>Cancel</BigButton>
      </div>
    </article>
  );
}

function CompleteCard({ d, busy, onRemove }: { d: Download; busy: boolean; onRemove: (d: Download) => void }) {
  const { data } = useSWR<Download>(`/api/torrents/${d.hash}`, (u: string) => apiFetch<Download>(u), { revalidateOnFocus: false });
  const files = data?.files ?? [];
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const standalone = typeof window !== 'undefined' && isStandalone();

  async function save(opts: { fileIndex?: number; zip?: boolean }, key: string) {
    setError(null);
    setSaving(key);
    try {
      const { url } = await postJson<{ url: string }>(`/api/torrents/${d.hash}/link`, opts);
      setFallbackUrl(url);
      window.location.assign(url);
    } catch (e) {
      setError(e instanceof ClientError ? e.message : 'Could not start the download.');
    } finally {
      setTimeout(() => setSaving(null), 1500);
    }
  }

  const multi = files.length > 1;
  return (
    <article className="card complete" id={`dl-${d.hash}`} aria-label={d.name}>
      <div className="stack" style={{ gap: 6 }}>
        <p className="label" style={{ color: 'var(--accent)' }}>Download complete</p>
        <h3 className="title">{d.name}</h3>
        <p className="lead">Your file is ready.</p>
      </div>
      <p className="small">{formatBytes(d.sizeBytes)} · {formatDeletesIn(d.deletesAt)}</p>

      {!data && <p className="small" aria-live="polite">Loading file list…</p>}
      {data && !multi && files[0] && (
        <BigButton variant="primary" huge onClick={() => save({ fileIndex: files[0]!.index }, 'one')} disabled={busy || saving !== null}>
          {saving ? 'Starting…' : '↓ Save file to iPhone'}
        </BigButton>
      )}
      {multi && (
        <div className="files" role="list" aria-label="Files in this download">
          {files.map((f) => (
            <div className="file" role="listitem" key={f.index}>
              <p className="file-name">{f.name.split('/').slice(1).join('/') || f.name}</p>
              <BigButton variant="primary" onClick={() => save({ fileIndex: f.index }, `f${f.index}`)} disabled={busy || saving !== null} aria-label={`Save ${f.name}`}>
                {saving === `f${f.index}` ? 'Starting…' : `↓ Save · ${formatBytes(f.sizeBytes)}`}
              </BigButton>
            </div>
          ))}
          <BigButton huge onClick={() => save({ zip: true }, 'zip')} disabled={busy || saving !== null}>{saving === 'zip' ? 'Starting…' : 'Save all as ZIP'}</BigButton>
        </div>
      )}

      {fallbackUrl && (
        <p className="small">
          Nothing happened?{' '}
          <a href={fallbackUrl} target="_blank" rel="noopener noreferrer">Open in Safari</a>
          {standalone ? ' — this works even if saving inside the app does not.' : '.'}
        </p>
      )}
      {error && <p role="alert" className="error-text">{error}</p>}
      <BigButton variant="quiet" onClick={() => onRemove(d)} disabled={busy}>Remove</BigButton>
    </article>
  );
}
