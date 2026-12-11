export function ProgressBar({ value, label, paused = false, indeterminate = false }: { value: number; label: string; paused?: boolean; indeterminate?: boolean }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  if (indeterminate) {
    return (
      <div className="bar indeterminate" role="progressbar" aria-label={label} aria-busy="true" aria-valuetext="Working">
        <span />
      </div>
    );
  }
  return (
    <div className={`bar${paused ? ' paused' : ''}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}
