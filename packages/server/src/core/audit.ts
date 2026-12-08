import { getDb, nowIso, parseJson } from '../db/index.js';
import { id } from './ids.js';
import { redact } from './crypto.js';

export interface AuditRecord {
  id: string;
  actor: string;
  action: string;
  target: string | null;
  meta: Record<string, unknown>;
  at: string;
}

/** Append-only record of every outward-facing or privileged action. */
export function audit(
  actor: string,
  action: string,
  target?: string | null,
  meta: Record<string, unknown> = {},
): void {
  getDb()
    .prepare(
      `INSERT INTO audit_log(id, actor, action, target, meta_json, at)
       VALUES(?, ?, ?, ?, ?, ?)`,
    )
    .run(id('aud'), actor, action, target ?? null, redact(JSON.stringify(meta)), nowIso());
}

export function auditTrail(limit = 200): AuditRecord[] {
  const rows = getDb()
    .prepare(`SELECT * FROM audit_log ORDER BY at DESC, rowid DESC LIMIT ?`)
    .all(limit) as Array<Record<string, any>>;
  return rows.map((r) => ({
    id: r['id'] as string,
    actor: r['actor'] as string,
    action: r['action'] as string,
    target: r['target'] as string | null,
    meta: parseJson<Record<string, unknown>>(r['meta_json'] as string, {}),
    at: r['at'] as string,
  }));
}
