import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { getDb, nowIso } from '../db/index.js';
import { audit } from './audit.js';
import { config } from '../config.js';

/**
 * Device sessions.
 *
 * The master access token in the data directory stays the bootstrap key: it
 * is what you paste once on a new device. That device immediately exchanges
 * it for a session token of its own, and uses that from then on. The point is
 * revocation — losing a phone should cost you that one session, not force you
 * to regenerate the master token and sign every device in again.
 *
 * Only the SHA-256 of each session token is stored. A copy of the database is
 * therefore not a set of working credentials, which matters because the
 * database is the thing most likely to end up in a backup.
 */

export interface DeviceSession {
  id: string;
  label: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
  userAgent: string;
  createdIp: string;
}

/** Returned once, at sign-in. The token is never recoverable afterwards. */
export interface IssuedSession {
  session: DeviceSession;
  token: string;
}

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function rowToSession(r: Record<string, unknown>): DeviceSession {
  return {
    id: r['id'] as string,
    label: r['label'] as string,
    createdAt: r['created_at'] as string,
    lastSeenAt: r['last_seen_at'] as string,
    expiresAt: r['expires_at'] as string,
    revokedAt: (r['revoked_at'] as string | null) ?? null,
    userAgent: (r['user_agent'] as string) ?? '',
    createdIp: (r['created_ip'] as string) ?? '',
  };
}

/**
 * A short, human description of a device, from its user agent. Deliberately
 * coarse: enough to tell your phone from your laptop in the session list,
 * never a fingerprint.
 */
export function describeDevice(userAgent: string): string {
  const ua = userAgent || '';
  const platform = /iPhone/i.test(ua)
    ? 'iPhone'
    : /iPad/i.test(ua)
      ? 'iPad'
      : /Android/i.test(ua)
        ? 'Android'
        : /Macintosh|Mac OS X/i.test(ua)
          ? 'Mac'
          : /Windows/i.test(ua)
            ? 'Windows'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Device';
  const browser = /CriOS|Chrome/i.test(ua)
    ? 'Chrome'
    : /Firefox/i.test(ua)
      ? 'Firefox'
      : /Safari/i.test(ua)
        ? 'Safari'
        : null;
  return browser ? `${platform} · ${browser}` : platform;
}

/** Issue a session for a device. The caller must already hold the master token. */
export function createSession(args: {
  label?: string;
  userAgent?: string;
  ip?: string;
}): IssuedSession {
  const token = randomBytes(32).toString('hex');
  const id = `ses_${randomBytes(8).toString('hex')}`;
  const now = new Date();
  const expires = new Date(now.getTime() + config.sessionTtlMs);
  const label = (args.label ?? '').trim() || describeDevice(args.userAgent ?? '');

  getDb()
    .prepare(
      `INSERT INTO sessions(id, token_hash, label, created_at, last_seen_at,
         expires_at, revoked_at, user_agent, created_ip)
       VALUES(?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    )
    .run(
      id,
      hash(token),
      label.slice(0, 80),
      now.toISOString(),
      now.toISOString(),
      expires.toISOString(),
      (args.userAgent ?? '').slice(0, 300),
      args.ip ?? '',
    );

  audit('ceo', 'session.created', id, { label });
  const session = sessionById(id)!;
  return { session, token };
}

/**
 * Resolve a presented token to a live session, and record that it was used.
 *
 * Returns null for an unknown, revoked or expired token — the caller cannot
 * tell which, deliberately.
 */
export function useSession(token: string, now = new Date()): DeviceSession | null {
  if (!token) return null;
  const row = getDb()
    .prepare(`SELECT * FROM sessions WHERE token_hash = ?`)
    .get(hash(token)) as Record<string, unknown> | undefined;
  if (!row) return null;

  const session = rowToSession(row);
  if (session.revokedAt !== null) return null;
  if (new Date(session.expiresAt).getTime() <= now.getTime()) return null;

  // Last seen is coarse on purpose: a write on every single request would
  // turn a read-only page into constant disk traffic.
  if (now.getTime() - new Date(session.lastSeenAt).getTime() > 60_000) {
    getDb()
      .prepare(`UPDATE sessions SET last_seen_at = ? WHERE id = ?`)
      .run(now.toISOString(), session.id);
  }
  return session;
}

export function sessionById(id: string): DeviceSession | null {
  const row = getDb().prepare(`SELECT * FROM sessions WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToSession(row) : null;
}

/** Every session, newest first. Tokens are never included. */
export function listSessions(): DeviceSession[] {
  const rows = getDb()
    .prepare(`SELECT * FROM sessions ORDER BY created_at DESC`)
    .all() as Array<Record<string, unknown>>;
  return rows.map(rowToSession);
}

/** Revoke one session. Already-revoked sessions stay as they are. */
export function revokeSession(id: string): boolean {
  const res = getDb()
    .prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`)
    .run(nowIso(), id);
  if (res.changes > 0) audit('ceo', 'session.revoked', id);
  return res.changes > 0;
}

/** Revoke every session but the one named. For "sign out everywhere else". */
export function revokeOtherSessions(keepId: string): number {
  const res = getDb()
    .prepare(`UPDATE sessions SET revoked_at = ? WHERE id != ? AND revoked_at IS NULL`)
    .run(nowIso(), keepId);
  if (res.changes > 0) audit('ceo', 'session.revoked_others', keepId, { count: res.changes });
  return res.changes;
}

/** Constant-time compare against the master token. */
export function isMasterToken(given: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(config.accessToken);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
