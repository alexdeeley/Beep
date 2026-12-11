import { NextResponse, type NextRequest } from 'next/server';
import { ConfigError, getConfig } from '@/lib/config';
import { isAuthenticated } from '@/lib/session';

// Next 16 renamed "middleware" to "proxy" and runs it on the Node.js runtime. Same job: every page and API route needs a
// session, except the sign-in page, the sign-in call, the health check and signed /dl links (see DECISIONS.md).

const PUBLIC = [/^\/login$/, /^\/api\/auth\/login$/, /^\/api\/health$/, /^\/dl\//];

function csp(nonce: string): string {
  const dev = process.env.NODE_ENV !== 'production';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  let cfg;
  try {
    cfg = getConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      return new NextResponse('Torrent Box is not configured correctly. Check the server logs.', { status: 500 });
    }
    throw e;
  }

  const isApi = pathname.startsWith('/api/');
  const isPublic = PUBLIC.some((re) => re.test(pathname));
  const authed = await isAuthenticated(cfg, request);

  if (!isPublic && !authed) {
    if (isApi) return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Please sign in again.' } }, { status: 401, headers: { 'cache-control': 'no-store' } });
    return NextResponse.redirect(new URL('/login', cfg.publicUrl));
  }
  if (pathname === '/login' && authed) return NextResponse.redirect(new URL('/', cfg.publicUrl));

  if (isApi || pathname.startsWith('/dl/')) return NextResponse.next();

  // Pages: a fresh nonce per request so scripts can run without 'unsafe-inline'.
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
  const policy = csp(nonce);
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', policy);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('content-security-policy', policy);
  res.headers.set('cache-control', 'no-store');
  return res;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|icons/|manifest.webmanifest|sw.js|offline.html|favicon.ico|apple-touch-icon.png).*)'],
};
