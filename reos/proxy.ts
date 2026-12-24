// Next.js request proxy: exposes the path to server layouts (for navigation state)
// and turns away unauthenticated requests to private pages before any rendering.
import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC = [/^\/login/, /^\/rent/, /^\/ar\/rent/, /^\/api\/auth/, /^\/api\/locale/, /^\/api\/public/, /^\/api\/health/,
  /^\/sitemap\.xml$/, /^\/robots\.txt$/, /^\/_next/, /^\/favicon/];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isPublic = pathname === '/' || PUBLIC.some((re) => re.test(pathname));
  if (!isPublic && !request.cookies.get('reos_session')) {
    if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    return NextResponse.redirect(new URL('/login', request.url));
  }
  const headers = new Headers(request.headers);
  headers.set('x-reos-path', pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ['/((?!_next/static|_next/image).*)'] };
