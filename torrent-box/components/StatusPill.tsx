import type { StatusInfo } from '@/lib/types';

export type PillModel = { kind: 'ready' | 'busy' | 'warn' | 'bad'; text: string };

export function pillFor(status: StatusInfo | undefined, offline: boolean): PillModel {
  if (offline || (status && !status.engine.reachable)) return { kind: 'bad', text: 'Engine offline' };
  if (!status) return { kind: 'ready', text: 'Ready' };
  const pct = Math.max(status.disk.usedPercent, status.quota.usedPercent);
  if (pct > 85) return { kind: 'warn', text: `Disk ${pct}%` };
  const active = status.counts.downloading + status.counts.metadata + status.counts.stalled;
  if (active > 0) return { kind: 'busy', text: `Downloading ${active}` };
  return { kind: 'ready', text: 'Ready' };
}

export function StatusPill({ status, offline }: { status: StatusInfo | undefined; offline: boolean }) {
  const p = pillFor(status, offline);
  return (
    <span className={`pill ${p.kind}`} role="status" aria-live="polite">
      {p.text}
    </span>
  );
}
