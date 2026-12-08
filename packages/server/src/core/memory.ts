import type { DepartmentId, Memory, MemoryKind, MemoryStatus } from '@ai-os/shared';
import { getDb, nowIso } from '../db/index.js';
import { audit } from './audit.js';
import { publish, recordActivity } from './bus.js';
import { id } from './ids.js';
import { memoryDisabled } from './state.js';

function rowToMemory(r: Record<string, any>): Memory {
  return {
    id: r['id'] as string,
    kind: r['kind'] as MemoryKind,
    text: r['text'] as string,
    scope: r['scope'] as DepartmentId | '*',
    status: r['status'] as MemoryStatus,
    evidence: r['evidence'] as number,
    confidence: r['confidence'] as number,
    sourceTaskId: r['source_task_id'] as string | null,
    expiresAt: r['expires_at'] as string | null,
    createdAt: r['created_at'] as string,
    confirmedAt: r['confirmed_at'] as string | null,
  };
}

/**
 * Observe a candidate preference.
 *
 * Repeated observations raise evidence and confidence, but a memory is NEVER
 * used in a prompt until the CEO confirms it. Nothing is learned silently, and
 * no inferred psychological profile is ever built — only statements the CEO
 * can read, correct or delete.
 */
export function proposeMemory(args: {
  kind: MemoryKind;
  text: string;
  scope?: DepartmentId | '*';
  sourceTaskId?: string | null;
  confidence?: number;
  retentionDays?: number;
}): Memory | null {
  if (memoryDisabled()) return null;

  const scope = args.scope ?? '*';
  const db = getDb();
  const existing = db
    .prepare(`SELECT * FROM memories WHERE kind = ? AND text = ? AND scope = ?`)
    .get(args.kind, args.text, scope) as Record<string, any> | undefined;

  if (existing) {
    db.prepare(
      `UPDATE memories SET evidence = evidence + 1,
         confidence = MIN(0.95, confidence + 0.15) WHERE id = ?`,
    ).run(existing['id']);
    const updated = rowToMemory(
      db.prepare(`SELECT * FROM memories WHERE id = ?`).get(existing['id']) as Record<string, any>,
    );
    publish({ type: 'memory', data: updated });
    return updated;
  }

  const mem: Memory = {
    id: id('mem'),
    kind: args.kind,
    text: args.text,
    scope,
    status: 'proposed',
    evidence: 1,
    confidence: args.confidence ?? 0.45,
    sourceTaskId: args.sourceTaskId ?? null,
    expiresAt: args.retentionDays
      ? new Date(Date.now() + args.retentionDays * 86_400_000).toISOString()
      : null,
    createdAt: nowIso(),
    confirmedAt: null,
  };
  db.prepare(
    `INSERT INTO memories(id, kind, text, scope, status, evidence, confidence,
       source_task_id, expires_at, created_at, confirmed_at)
     VALUES(@id, @kind, @text, @scope, @status, @evidence, @confidence,
       @sourceTaskId, @expiresAt, @createdAt, NULL)`,
  ).run(mem);

  publish({ type: 'memory', data: mem });
  recordActivity({
    kind: 'memory.proposed',
    text: {
      en: `Possible preference noted: "${mem.text}" — unused until you confirm it.`,
      ar: `تفضيل محتمل: «${mem.text}» — لن يُستخدم قبل تأكيدك.`,
    },
    path: 'rule',
  });
  return mem;
}

export function resolveMemory(
  memoryId: string,
  status: 'confirmed' | 'rejected' | 'archived',
): Memory | null {
  const db = getDb();
  db.prepare(`UPDATE memories SET status = ?, confirmed_at = ? WHERE id = ?`).run(
    status,
    status === 'confirmed' ? nowIso() : null,
    memoryId,
  );
  const row = db.prepare(`SELECT * FROM memories WHERE id = ?`).get(memoryId) as
    | Record<string, any>
    | undefined;
  if (!row) return null;
  const mem = rowToMemory(row);
  audit('ceo', `memory.${status}`, mem.id, { text: mem.text });
  publish({ type: 'memory', data: mem });
  if (status === 'confirmed') {
    recordActivity({
      kind: 'memory.confirmed',
      text: {
        en: `Confirmed: "${mem.text}". Every employee applies it from now on.`,
        ar: `تم التأكيد: «${mem.text}». سيطبّقه جميع الموظفين من الآن.`,
      },
      path: 'system',
    });
  }
  return mem;
}

/** Edit a memory's wording. Editing resets it to proposed for re-confirmation. */
export function editMemory(memoryId: string, text: string): Memory | null {
  const db = getDb();
  db.prepare(
    `UPDATE memories SET text = ?, status = 'proposed', confirmed_at = NULL WHERE id = ?`,
  ).run(text.trim(), memoryId);
  const row = db.prepare(`SELECT * FROM memories WHERE id = ?`).get(memoryId) as
    | Record<string, any>
    | undefined;
  if (!row) return null;
  audit('ceo', 'memory.edited', memoryId, { text });
  const mem = rowToMemory(row);
  publish({ type: 'memory', data: mem });
  return mem;
}

export function deleteMemory(memoryId: string): boolean {
  const res = getDb().prepare(`DELETE FROM memories WHERE id = ?`).run(memoryId);
  if (res.changes) audit('ceo', 'memory.deleted', memoryId);
  return res.changes > 0;
}

export function listMemories(status?: MemoryStatus): Memory[] {
  const db = getDb();
  const rows = (
    status
      ? db.prepare(`SELECT * FROM memories WHERE status = ? ORDER BY created_at DESC`).all(status)
      : db.prepare(`SELECT * FROM memories ORDER BY created_at DESC`).all()
  ) as Array<Record<string, any>>;
  return rows.map(rowToMemory);
}

/** Full export, so the CEO can take their memory with them. */
export function exportMemories(): Memory[] {
  audit('ceo', 'memory.exported');
  return listMemories();
}

/** Drop memories past their retention window. Pure clock arithmetic. */
export function pruneExpiredMemories(): number {
  const res = getDb()
    .prepare(`DELETE FROM memories WHERE expires_at IS NOT NULL AND expires_at < ?`)
    .run(nowIso());
  return res.changes;
}

/**
 * The only memories that ever reach a prompt: confirmed, in scope, strongest
 * first, and capped so the stable prefix stays small enough to cache.
 */
export function confirmedContext(scope: DepartmentId, limit = 12): string[] {
  if (memoryDisabled()) return [];
  const rows = getDb()
    .prepare(
      `SELECT text FROM memories
       WHERE status = 'confirmed' AND (scope = '*' OR scope = ?)
         AND (expires_at IS NULL OR expires_at > ?)
       ORDER BY confidence DESC, evidence DESC LIMIT ?`,
    )
    .all(scope, nowIso(), limit) as Array<{ text: string }>;
  return rows.map((r) => r.text);
}
