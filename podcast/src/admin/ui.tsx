import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';

export function useApi<T>(path: string | null): { data: T | null; error: string; reload: () => void; loading: boolean } {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(!!path), [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true; setLoading(true);
    api<T>(path).then((d) => { if (live) { setData(d); setError(''); } }).catch((e) => live && setError(e.message)).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [path, n]);
  return { data, error, loading, reload: useCallback(() => setN((x) => x + 1), []) };
}

export const Msg = ({ kind, children }: { kind: 'error' | 'ok' | 'info'; children: ReactNode }) => children ? <div className={`msg ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div> : null;
export const Field = ({ label, hint, children, id }: { label: string; hint?: string; children: ReactNode; id: string }) => (
  <div className="field"><label htmlFor={id}>{label}</label>{children}{hint && <p className="hint" id={`${id}-h`}>{hint}</p>}</div>
);
export const bytes = (n: number) => (n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
export const dur = (s: number) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`; };
export const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const toLocalInput = (ms: number | null) => { if (!ms) return ''; const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
export const fromLocalInput = (v: string): number | null => (v ? new Date(v).getTime() : null);
export const nav = (to: string) => { location.hash = to; };

export function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="btn" onClick={() => { (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); }, () => window.prompt('Copy this', text)); }}>{done ? 'Copied' : label}</button>;
}
