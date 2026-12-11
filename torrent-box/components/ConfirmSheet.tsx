'use client';
import { useEffect, useRef } from 'react';
import { BigButton } from './BigButton';

export function ConfirmSheet({ title, body, confirmLabel, cancelLabel = 'Keep it', onConfirm, onCancel, busy = false }: {
  title: string; body: string; confirmLabel: string; cancelLabel?: string; onConfirm: () => void; onCancel: () => void; busy?: boolean;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [onCancel]);
  return (
    <div className="scrim" onClick={onCancel}>
      <div className="sheet" role="alertdialog" aria-modal="true" aria-labelledby="sheet-title" aria-describedby="sheet-body" onClick={(e) => e.stopPropagation()}>
        <h2 id="sheet-title" className="title">{title}</h2>
        <p id="sheet-body" className="lead">{body}</p>
        <BigButton variant="danger-solid" onClick={onConfirm} disabled={busy}>{busy ? 'Working…' : confirmLabel}</BigButton>
        <button ref={cancelRef} type="button" className="btn" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
      </div>
    </div>
  );
}
