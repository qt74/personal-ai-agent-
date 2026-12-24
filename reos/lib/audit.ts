/**
 * Append-only audit trail. Every state change writes one row; the table rejects
 * updates and deletes at the database level, so a record cannot be rewritten later.
 */
import type { PoolClient } from 'pg';
import { withOrg } from './db';

export type AuditEvent = {
  organisationId: string;
  actorUserId?: string | null;
  actorKind?: 'user' | 'agent' | 'system';
  actorLabel?: string | null;
  action: string;
  subjectTable?: string | null;
  subjectId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  requestId?: string | null;
};

const REDACTED_KEYS = /password|secret|token|api_key|iban|mfa/i;

/** Strips anything credential-shaped before it reaches the log. */
function sanitise(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (Array.isArray(value)) return value.map(sanitise);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = REDACTED_KEYS.test(k) ? '[redacted]' : sanitise(v);
    }
    return out;
  }
  return value;
}

export async function recordAudit(event: AuditEvent, client?: PoolClient): Promise<void> {
  // Audit rows are organisation-scoped like everything else, so they are written in
  // the caller's transaction or, failing that, in a scoped transaction of their own.
  if (!client) {
    await withOrg(event.organisationId, (scoped) => recordAudit(event, scoped));
    return;
  }
  await client.query(
    `insert into audit_log
       (organisation_id, actor_user_id, actor_kind, actor_label, action,
        subject_table, subject_id, before_state, after_state, ip, request_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      event.organisationId,
      event.actorUserId ?? null,
      event.actorKind ?? 'user',
      event.actorLabel ?? null,
      event.action,
      event.subjectTable ?? null,
      event.subjectId ?? null,
      event.before === undefined ? null : JSON.stringify(sanitise(event.before)),
      event.after === undefined ? null : JSON.stringify(sanitise(event.after)),
      event.ip ?? null,
      event.requestId ?? null,
    ],
  );
}
