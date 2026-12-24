import { NextResponse, type NextRequest } from 'next/server';
import { currentSession, revokeSession, SESSION_COOKIE } from '@/lib/auth';
import { recordAudit } from '@/lib/audit';
import { assertSameOrigin } from '@/lib/http';

export async function POST(request: NextRequest) {
  assertSameOrigin(request);
  const session = await currentSession();
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token) await revokeSession(token);
  if (session) {
    await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'auth.logout' });
  }
  const response = NextResponse.redirect(new URL('/login', request.url), 303);
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
