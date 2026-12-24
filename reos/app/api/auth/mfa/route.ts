import { NextResponse, type NextRequest } from 'next/server';
import { currentSession, hashToken, SESSION_COOKIE } from '@/lib/auth';
import { orgQuery, query } from '@/lib/db';
import { verifyTotp } from '@/lib/totp';
import { recordAudit } from '@/lib/audit';
import { assertSameOrigin, backTo, clientIp } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';

// A 6-digit code must not be guessable: 5 wrong codes end the session (password needed again),
// and 15 wrong codes per user per hour end every attempt until the hour passes.
const MFA_ATTEMPTS = 5;

export async function POST(request: NextRequest) {
  assertSameOrigin(request);
  const session = await currentSession();
  if (!session) return backTo(request, '/login', { error: 'expired' });
  const code = String((await request.formData()).get('code') ?? '').trim();

  const [user] = await orgQuery<{ mfa_secret: string | null }>(
    session.organisationId, 'select mfa_secret from app_user where id = $1', [session.userId]);
  const ok = Boolean(user?.mfa_secret && verifyTotp(user.mfa_secret, code));

  await recordAudit({
    organisationId: session.organisationId, actorUserId: session.userId,
    action: ok ? 'auth.mfa.passed' : 'auth.mfa.failed', ip: clientIp(request),
  });
  const token = request.cookies.get(SESSION_COOKIE)!.value;
  if (!ok) {
    const sessionOk = rateLimit(`mfa-fail:${session.sessionId}`, MFA_ATTEMPTS - 1, 15 * 60_000);
    const userOk = rateLimit(`mfa-fail-user:${session.userId}`, 3 * MFA_ATTEMPTS, 60 * 60_000);   // across re-logins
    if (!sessionOk || !userOk) {
      await query('select session_revoke($1)', [hashToken(token)]);
      return backTo(request, '/login', { error: 'locked' });
    }
    return backTo(request, '/login/mfa', { error: '1' });
  }

  await query('select session_mark_mfa($1)', [hashToken(token)]);
  return NextResponse.redirect(new URL('/dashboard', request.url), 303);
}
