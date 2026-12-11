'use client';
import { useState } from 'react';
import { isIos, isStandalone, useClientFlag } from '@/lib/client';
import { BigButton } from './BigButton';

const KEY = 'tb_install_hint_dismissed';

function eligible(): boolean {
  try {
    return isIos() && !isStandalone() && localStorage.getItem(KEY) !== '1';
  } catch {
    return false; // storage blocked: skip the hint
  }
}

/** One-time hint, shown only in Safari (not once the app is on the home screen). */
export function InstallHint() {
  const canShow = useClientFlag(eligible);
  const [dismissed, setDismissed] = useState(false);
  if (!canShow || dismissed) return null;
  return (
    <section className="hint" aria-label="Add to Home Screen">
      <h2 className="label">Add to your Home Screen</h2>
      <p>For the full-screen app: tap the <strong>Share</strong> button in Safari, then <strong>Add to Home Screen</strong>.</p>
      <BigButton variant="quiet" onClick={() => { try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ } setDismissed(true); }}>Got it</BigButton>
    </section>
  );
}
