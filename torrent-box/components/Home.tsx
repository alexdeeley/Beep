'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import type { Download, Notice, StatusInfo } from '@/lib/types';
import { apiFetch, ClientError, postJson } from '@/lib/client';
import { AddTorrentCard } from './AddTorrentCard';
import { ConfirmSheet } from './ConfirmSheet';
import { DownloadCard } from './DownloadCard';
import { InstallHint } from './InstallHint';
import { StatusPill } from './StatusPill';
import { BigButton } from './BigButton';

type ListResponse = { downloads: Download[]; notices: Notice[] };
const json = <T,>(url: string) => apiFetch<T>(url);

export function Home() {
  const [lastOk, setLastOk] = useState<number | null>(null);
  // Every 2 s while something is running, every 10 s when idle; SWR pauses polling while the page is hidden.
  const { data, error, mutate } = useSWR<ListResponse>('/api/torrents', json, {
    refreshInterval: (latest) => (latest?.downloads.some((d) => d.state !== 'complete' && d.state !== 'paused') ? 2000 : 10000),
    refreshWhenHidden: false, revalidateOnFocus: true, keepPreviousData: true,
    onSuccess: () => setLastOk(Date.now()),
  });
  const { data: status, error: statusError, mutate: mutateStatus } = useSWR<StatusInfo>('/api/status', json, {
    refreshInterval: (latest) => (latest && latest.active > 0 ? 2000 : 10000),
    refreshWhenHidden: false, keepPreviousData: true,
  });

  const [confirm, setConfirm] = useState<Download | null>(null);
  const [removeNotice, setRemoveNotice] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const pendingScroll = useRef<string | null>(null);
  useEffect(() => { document.documentElement.dataset.ready = '1'; }, []); // lets tests (and anything else) know the page is interactive

  // After adding something, scroll its card into view as soon as it shows up in the list.
  useEffect(() => {
    const hash = pendingScroll.current;
    if (hash && data?.downloads.some((d) => d.hash === hash)) {
      const el = document.getElementById(`dl-${hash}`);
      if (el) {
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
        pendingScroll.current = null;
      }
    }
  }, [data]);

  const refresh = useCallback(() => { void mutate(); void mutateStatus(); }, [mutate, mutateStatus]);

  async function run(key: string, fn: () => Promise<unknown>) {
    setActing(key);
    setActionError(null);
    try { await fn(); } catch (e) { setActionError(e instanceof ClientError ? e.message : 'That did not work.'); }
    finally { setActing(null); refresh(); }
  }
  const pause = (hash: string) => run(hash, () => postJson(`/api/torrents/${hash}/pause`));
  const resume = (hash: string) => run(hash, () => postJson(`/api/torrents/${hash}/resume`));
  const del = async (hash: string) => { await run(hash, () => apiFetch(`/api/torrents/${hash}`, { method: 'DELETE' })); setConfirm(null); setRemoveNotice(null); };

  const offline = !!error && !data;
  const reconnecting = !!error || !!statusError;
  const downloads = data?.downloads ?? [];

  return (
    <main className="shell">
      <header className="header">
        <span className="wordmark">Torrent Box</span>
        <StatusPill status={status} offline={offline || (!!statusError && !status)} />
      </header>

      <InstallHint />
      <AddTorrentCard onAdded={(hash) => { pendingScroll.current = hash; refresh(); }} />

      <h2 className="section-title">Downloads</h2>
      {actionError && <p role="alert" className="error-text" style={{ marginBottom: 12 }}>{actionError}</p>}
      <div className="stack">
        {(data?.notices ?? []).map((n) => (
          <article key={n.hash} className="card notice" aria-label={`Removed: ${n.name}`}>
            <p className="label" style={{ color: 'var(--danger)' }}>Removed</p>
            <h3 className="title">{n.name}</h3>
            <p className="lead">{n.reason}</p>
            <BigButton variant="quiet" onClick={() => void run(n.hash, () => apiFetch(`/api/torrents/${n.hash}`, { method: 'DELETE' }))}>Dismiss</BigButton>
          </article>
        ))}
        {!data && !error && <p className="empty" aria-live="polite">Loading…</p>}
        {data && downloads.length === 0 && !(data.notices.length) && <p className="empty">Nothing downloading. Add a torrent above to get started.</p>}
        {downloads.map((d) => (
          <DownloadCard
            key={d.hash} d={d} busy={acting === d.hash}
            onPause={pause} onResume={resume}
            onCancel={(x) => setConfirm(x)} onRemove={(x) => setRemoveNotice(x.hash)}
          />
        ))}
      </div>

      <p className={`updated${reconnecting ? ' bad' : ''}`} role="status" aria-live="polite">
        {reconnecting ? 'Reconnecting…' : lastOk ? `Last updated ${new Date(lastOk).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : ''}
      </p>

      {confirm && (
        <ConfirmSheet
          title="Delete download and its files?"
          body={`“${confirm.name || 'This download'}” will be stopped and removed from the server. This can’t be undone.`}
          confirmLabel="Delete" busy={acting === confirm.hash} onCancel={() => setConfirm(null)} onConfirm={() => void del(confirm.hash)}
        />
      )}
      {removeNotice && (
        <ConfirmSheet
          title="Delete download and its files?"
          body="The file will be removed from the server. Make sure you have saved it first."
          confirmLabel="Delete" busy={acting === removeNotice} onCancel={() => setRemoveNotice(null)} onConfirm={() => void del(removeNotice)}
        />
      )}
    </main>
  );
}
