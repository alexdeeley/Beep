// Browser-side helpers: a tiny fetch wrapper that turns API errors into messages a person can read.

export class ClientError extends Error {
  constructor(message: string, public readonly status: number, public readonly code: string) {
    super(message);
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: 'same-origin', ...init, headers: { accept: 'application/json', ...(init.headers ?? {}) } });
  } catch {
    throw new ClientError('Can’t reach the server. Check your connection.', 0, 'NETWORK');
  }
  if (res.status === 401 && typeof window !== 'undefined' && !path.startsWith('/api/auth/')) {
    // A full page load is intended here: it clears client state and gets a fresh CSP nonce.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/login';
    throw new ClientError('Please sign in again.', 401, 'UNAUTHORIZED');
  }
  const data = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  if (!res.ok) throw new ClientError(data?.error?.message ?? `Something went wrong (${res.status}).`, res.status, data?.error?.code ?? 'ERROR');
  return data as T;
}

export const postJson = <T>(path: string, body?: unknown) =>
  apiFetch<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

export const isStandalone = (): boolean =>
  typeof window !== 'undefined' &&
  ((window.navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches);

export const isIos = (): boolean =>
  typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

import { useSyncExternalStore } from 'react';
const noopSubscribe = () => () => {};
/** A value that only exists in the browser (false while rendering on the server), without setState-in-effect. */
export function useClientFlag(read: () => boolean): boolean {
  return useSyncExternalStore(noopSubscribe, read, () => false);
}
