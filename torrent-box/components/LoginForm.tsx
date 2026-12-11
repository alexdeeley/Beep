'use client';
import { useEffect, useState } from 'react';
import { ClientError, postJson } from '@/lib/client';
import { BigButton } from './BigButton';

export function LoginForm() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { document.documentElement.dataset.ready = '1'; }, []);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await postJson('/api/auth/login', { password });
      // Full page load on purpose: the new session cookie must be sent with the next page request.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = '/';
    } catch (e) {
      setError(e instanceof ClientError ? e.message : 'Could not sign in.');
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <div className="header" style={{ position: 'static', border: 0, margin: 0, padding: 0 }}>
        <span className="wordmark">Torrent Box</span>
      </div>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label htmlFor="password" className="label">Password</label>
        <input id="password" className="field" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)}
          aria-invalid={error ? true : undefined} aria-describedby={error ? 'login-error' : undefined} />
        {error && <p id="login-error" role="alert" className="error-text">{error}</p>}
        <BigButton variant="primary" huge type="submit" disabled={busy || password.length === 0}>{busy ? 'Unlocking…' : 'Unlock'}</BigButton>
      </form>
      <p className="legal">Only download content you have permission to obtain.</p>
    </main>
  );
}
