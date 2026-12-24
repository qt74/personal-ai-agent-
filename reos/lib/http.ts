/** Helpers for route handlers: origin checks (CSRF defence), client IP, JSON errors. */
import { NextResponse, type NextRequest } from 'next/server';
import { AuthError, ForbiddenError } from './auth';

export function assertSameOrigin(request: NextRequest): void {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!origin || !host) throw new ForbiddenError('Missing origin');
  if (new URL(origin).host !== host) throw new ForbiddenError('Cross-origin request refused');
}

/**
 * Client IP as seen by our own edge. X-Forwarded-For is appended to by each proxy, and
 * anything to the left of our proxies' entries is client-supplied and can be forged, so we
 * read the entry TRUSTED_PROXY_HOPS positions from the right (default 1: one load balancer).
 */
export function clientIp(request: NextRequest): string | null {
  const forwarded = request.headers.get('x-forwarded-for');
  if (!forwarded) return null;
  const hops = forwarded.split(',').map((s) => s.trim()).filter(Boolean);
  const trusted = Math.max(1, Number(process.env.TRUSTED_PROXY_HOPS ?? 1));
  return hops[Math.max(0, hops.length - trusted)] ?? null;
}

export function errorResponse(error: unknown): NextResponse {
  if (error instanceof AuthError) return NextResponse.json({ error: error.message }, { status: 401 });
  if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message }, { status: 403 });
  if (error instanceof ValidationError) return NextResponse.json({ error: error.message, issues: error.issues }, { status: 422 });
  const message = error instanceof Error ? error.message : 'Unexpected error';
  // Database constraint violations are business-rule failures, reported as such.
  const code = (error as { code?: string })?.code;
  if (code && /^(23|P0)/.test(code)) return NextResponse.json({ error: message }, { status: 409 });
  console.error(error);
  return NextResponse.json({ error: 'Internal error' }, { status: 500 });
}

export class ValidationError extends Error {
  constructor(message: string, readonly issues: unknown = null) { super(message); }
}

/** Redirect back to a page with a flash message in the query string (works without JavaScript). */
export function backTo(request: NextRequest, path: string, params: Record<string, string>): NextResponse {
  const url = new URL(path, request.url);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url, 303);
}
