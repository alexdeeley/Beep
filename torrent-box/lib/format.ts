const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

export function formatBytes(bytes: number, digits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const i = Math.min(UNITS.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const v = bytes / 1024 ** i;
  const shown = i === 0 ? String(Math.round(v)) : v >= 100 ? String(Math.round(v)) : v.toFixed(digits).replace(/\.0$/, '');
  return `${shown} ${UNITS[i]}`;
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond < 1) return '0 B/s';
  return `${formatBytes(bytesPerSecond)}/s`;
}

/** "12 min remaining", "1 h 5 min remaining", "Almost done". */
export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return 'Calculating time…';
  if (seconds < 45) return 'Almost done';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${Math.max(1, mins)} min remaining`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 24) return m ? `${h} h ${m} min remaining` : `${h} h remaining`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${d} d ${rh} h remaining` : `${d} d remaining`;
}

/** "Deletes in 2 days", "Deletes in 5 hours", "Deletes soon". */
export function formatDeletesIn(deletesAtIso: string | null, now = Date.now()): string {
  if (!deletesAtIso) return '';
  const ms = Date.parse(deletesAtIso) - now;
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'Deletes soon';
  const hours = ms / 3600e3;
  if (hours < 1) return 'Deletes in under an hour';
  if (hours < 48) {
    const h = Math.round(hours);
    return `Deletes in ${h} hour${h === 1 ? '' : 's'}`;
  }
  const d = Math.round(hours / 24);
  return `Deletes in ${d} days`;
}

export function formatPercent(progress: number): string {
  const p = Math.max(0, Math.min(1, progress)) * 100;
  if (p >= 100) return '100%';
  if (p > 0 && p < 1) return '<1%';
  return `${Math.floor(p)}%`;
}
