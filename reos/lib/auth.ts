/**
 * Authentication: scrypt password hashing, opaque session cookies and MFA state.
 * Passwords are never stored or logged in any reversible form. The session cookie
 * holds a random 32-byte token; only its SHA-256 is stored, so a database leak
 * cannot be replayed as a login.
 */
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cookies } from 'next/headers';
import { env } from './env';
import { query } from './db';

type ScryptOpts = { N: number; r: number; p: number; maxmem: number };
const scrypt = promisify(scryptCb) as (p: string | Buffer, s: Buffer, k: number, o: ScryptOpts) => Promise<Buffer>;
const opts = (n: number, r: number, p: number): ScryptOpts => ({ N: n, r, p, maxmem: 256 * n * r + 1024 * 1024 });

const N = 16384, R = 8, P = 1, KEYLEN = 64;
export const SESSION_COOKIE = 'reos_session';

export async function hashPassword(plain: string): Promise<string> {
  if (plain.length < 12) throw new Error('Password must be at least 12 characters');
  const salt = randomBytes(16);
  const derived = await scrypt(plain, salt, KEYLEN, opts(N, R, P));
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  // Parameters are read from the stored hash, so the cost can be raised later without breaking old hashes.
  const [n, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![n, r, p].every((x) => Number.isInteger(x) && x > 0) || n > 2 ** 20) return false;
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  const derived = await scrypt(plain, salt, expected.length, opts(n, r, p));
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(`${token}:${env.sessionSecret}`).digest('hex');
}

export type SessionUser = {
  userId: string;
  organisationId: string;
  sessionId: string;
  locale: 'en' | 'ar';
  mfaSatisfied: boolean;
};

export async function createSession(
  userId: string,
  meta: { ip?: string | null; userAgent?: string | null; mfaSatisfied: boolean },
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + env.sessionTtlHours * 3_600_000);
  await query('select session_create($1, $2, $3, $4, $5, $6)',
    [userId, hashToken(token), expiresAt, meta.ip ?? null, meta.userAgent ?? null, meta.mfaSatisfied]);
  return { token, expiresAt };
}

export async function revokeSession(token: string): Promise<void> {
  await query('select session_revoke($1)', [hashToken(token)]);
}

/** Reads the current session from the request cookie. Returns null when unauthenticated. */
export async function currentSession(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const rows = await query<{
    session_id: string; user_id: string; organisation_id: string;
    expires_at: Date; revoked_at: Date | null; mfa_satisfied: boolean;
    locale: 'en' | 'ar'; is_active: boolean;
  }>('select * from auth_lookup_session($1)', [hashToken(token)]);

  const row = rows[0];
  if (!row || row.revoked_at || !row.is_active || row.expires_at.getTime() < Date.now()) return null;

  return {
    userId: row.user_id,
    organisationId: row.organisation_id,
    sessionId: row.session_id,
    locale: row.locale,
    mfaSatisfied: row.mfa_satisfied,
  };
}

export async function requireSession(): Promise<SessionUser> {
  const session = await currentSession();
  if (!session) throw new AuthError('Authentication required');
  return session;
}

export class AuthError extends Error {
  readonly status = 401;
}
export class ForbiddenError extends Error {
  readonly status = 403;
}

/** Login with lockout after repeated failures. Returns null on any failure, without saying which part failed. */
export async function authenticate(email: string, password: string) {
  const rows = await query<{
    id: string; organisation_id: string; email: string; full_name: string;
    password_hash: string; mfa_secret: string | null; mfa_enforced: boolean;
    locale: 'en' | 'ar'; is_active: boolean; failed_logins: number; locked_until: Date | null;
  }>('select * from auth_lookup_user($1)', [email]);

  const user = rows[0];
  if (!user || !user.is_active) return null;
  if (user.locked_until && user.locked_until.getTime() > Date.now()) {
    return { locked: true as const, until: user.locked_until };
  }

  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    await query('select auth_record_attempt($1, false)', [user.id]);
    return null;
  }

  await query('select auth_record_attempt($1, true)', [user.id]);
  return {
    locked: false as const,
    user: {
      id: user.id,
      organisationId: user.organisation_id,
      fullName: user.full_name,
      locale: user.locale,
      mfaEnrolled: Boolean(user.mfa_secret),
      mfaEnforced: user.mfa_enforced,
    },
  };
}
