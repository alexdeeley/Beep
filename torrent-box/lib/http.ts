import { getConfig, ConfigError, type Config } from './config';
import { isAuthenticated } from './session';
import { ApiError, errorResponse } from './errors';
import { QbitClient, QbitError } from './qbittorrent';

type Ctx<P> = { params: Promise<P> };
export type ApiContext = { cfg: Config; qbit: QbitClient; request: Request };

let client: QbitClient | null = null;
let clientKey = '';
/** One client (and one qBittorrent session) per process. */
export function getQbit(cfg: Config): QbitClient {
  const k = `${cfg.qbitUrl}|${cfg.qbitUsername}|${cfg.qbitPassword}`;
  if (!client || clientKey !== k) { client = QbitClient.fromConfig(cfg); clientKey = k; }
  return client;
}
export function resetQbitForTests(): void { client = null; clientKey = ''; }

export function checkOrigin(request: Request, cfg: Pick<Config, 'publicOrigin'>): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && origin === cfg.publicOrigin;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Wraps a route handler: config, session, Origin check for anything that changes state, and uniform error JSON. */
export function api<P = Record<string, never>>(handler: (ctx: ApiContext, params: P) => Promise<Response>, opts: { auth?: boolean } = {}) {
  return async (request: Request, routeCtx?: Ctx<P>): Promise<Response> => {
    try {
      const cfg = getConfig();
      if (!SAFE.has(request.method) && !checkOrigin(request, cfg)) throw new ApiError(403, 'BAD_ORIGIN', 'That request did not come from this app.');
      if (opts.auth !== false && !(await isAuthenticated(cfg, request))) throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in again.');
      const params = routeCtx ? await routeCtx.params : ({} as P);
      return await handler({ cfg, qbit: getQbit(cfg), request }, params);
    } catch (e) {
      return toErrorResponse(e);
    }
  };
}

export function toErrorResponse(e: unknown): Response {
  if (e instanceof ApiError) return errorResponse(e.status, e.code, e.message, e.retryAfter ? { 'retry-after': String(e.retryAfter) } : {});
  if (e instanceof QbitError) {
    if (e.code === 'ENGINE_OFFLINE') return errorResponse(503, 'ENGINE_OFFLINE', 'The download engine isn’t reachable right now. Try again in a moment.');
    if (e.code === 'ENGINE_REJECTED') return errorResponse(409, e.code, e.message);
    return errorResponse(502, e.code, e.message);
  }
  if (e instanceof ConfigError) {
    console.error(e.message);
    return errorResponse(500, 'CONFIG', 'The app is not configured correctly. Check the server logs.');
  }
  console.error('unhandled error', e);
  return errorResponse(500, 'INTERNAL', 'Something went wrong on the server.');
}
