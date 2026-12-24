import { NextResponse, type NextRequest } from 'next/server';
import { authenticate, createSession, SESSION_COOKIE } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { assertSameOrigin, backTo, clientIp } from '@/lib/http';
import { env } from '@/lib/env';
import { isLimited, rateLimit } from '@/lib/rate-limit';

// Per-IP throttle on failed logins (against password spraying across many accounts).
// Per-account lockout (5 failures, 15 minutes) is enforced separately in the database.
const FAIL_LIMIT = 20;
const FAIL_WINDOW_MS = 15 * 60_000;

export async function POST(request: NextRequest) {
  try { assertSameOrigin(request); } catch { return backTo(request, '/login', { error: 'invalid' }); }
  const form = await request.formData();
  const email = String(form.get('email') ?? '').trim().slice(0, 254);
  const password = String(form.get('password') ?? '').slice(0, 1024);

  const failKey = `login-fail:${clientIp(request) ?? 'unknown'}`;
  if (isLimited(failKey, FAIL_LIMIT)) return backTo(request, '/login', { error: 'locked' });

  const result = await authenticate(email, password);
  if (!result) { rateLimit(failKey, FAIL_LIMIT, FAIL_WINDOW_MS); return backTo(request, '/login', { error: 'invalid' }); }
  if (result.locked) return backTo(request, '/login', { error: 'locked' });

  const { user } = result;
  const { token, expiresAt } = await createSession(user.id, {
    ip: clientIp(request), userAgent: request.headers.get('user-agent'), mfaSatisfied: !user.mfaEnrolled,
  });
  await recordAudit({
    organisationId: user.organisationId, actorUserId: user.id, action: 'auth.login',
    subjectTable: 'app_user', subjectId: user.id, ip: clientIp(request),
    after: { mfaRequired: user.mfaEnrolled },
  });

  const response = NextResponse.redirect(new URL(user.mfaEnrolled ? '/login/mfa' : '/dashboard', request.url), 303);
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true, secure: env.isProduction, sameSite: 'lax', path: '/', expires: expiresAt,
  });
  response.cookies.set('reos_locale', user.locale, { path: '/', sameSite: 'lax' });
  return response;
}
