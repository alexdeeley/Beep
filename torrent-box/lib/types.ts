/** The shape the browser sees. Raw qBittorrent fields never leave the server. */
export type DownloadState = 'metadata' | 'queued' | 'downloading' | 'paused' | 'stalled' | 'error' | 'complete';

export type DownloadFile = { index: number; name: string; sizeBytes: number };

export type Download = {
  hash: string;
  name: string;
  state: DownloadState;
  progress: number; // 0..1
  sizeBytes: number;
  doneBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  peers: number;
  addedAt: string; // ISO
  completedAt: string | null;
  deletesAt: string | null;
  /** A plain-words explanation for stalled and error states. */
  message?: string;
  files?: DownloadFile[];
};

/** A download the app removed on its own (for example because it was too big). */
export type Notice = { hash: string; name: string; reason: string; at: string };

export type StatusInfo = {
  version: string;
  engine: { reachable: boolean; version: string | null };
  disk: { freeBytes: number; totalBytes: number; usedPercent: number; minFreeBytes: number };
  quota: { usedBytes: number; quotaBytes: number; usedPercent: number };
  counts: Record<DownloadState, number>;
  active: number;
};

export type ApiErrorBody = { error: { code: string; message: string } };
