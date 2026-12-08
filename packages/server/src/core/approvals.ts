import type { Approval, ApprovalRisk, Bilingual } from '@ai-os/shared';
import { EMPLOYEE_BY_ID } from '@ai-os/shared';
import { getDb, nowIso, parseJson } from '../db/index.js';
import { audit } from './audit.js';
import { publish, recordActivity } from './bus.js';
import { id } from './ids.js';
import { proposeMemory } from './memory.js';

function rowToApproval(r: Record<string, any>): Approval {
  return {
    id: r['id'] as string,
    employeeId: r['employee_id'] as string,
    taskId: r['task_id'] as string | null,
    action: r['action'] as string,
    summary: { en: r['summary_en'] as string, ar: r['summary_ar'] as string },
    details: parseJson<Record<string, unknown>>(r['details_json'] as string, {}),
    risk: r['risk'] as ApprovalRisk,
    status: r['status'] as Approval['status'],
    offerStandingRule: Boolean(r['offer_standing_rule']),
    estimatedCostUsd: r['est_cost_usd'] as number,
    expiresAt: r['expires_at'] as string | null,
    createdAt: r['created_at'] as string,
    resolvedAt: r['resolved_at'] as string | null,
  };
}

/** Park an action until the CEO decides. Nothing irreversible happens before this resolves. */
export function requestApproval(args: {
  employeeId: string;
  taskId?: string | null;
  action: string;
  summary: Bilingual;
  details?: Record<string, unknown>;
  risk?: ApprovalRisk;
  offerStandingRule?: boolean;
  /** External cost of going ahead, when it is not free. */
  estimatedCostUsd?: number;
  /** Hours before the request lapses rather than sitting pending forever. */
  expiresInHours?: number;
}): Approval {
  const approval: Approval = {
    id: id('apr'),
    employeeId: args.employeeId,
    taskId: args.taskId ?? null,
    action: args.action,
    summary: args.summary,
    details: args.details ?? {},
    risk: args.risk ?? 'medium',
    status: 'pending',
    offerStandingRule: args.offerStandingRule ?? false,
    estimatedCostUsd: args.estimatedCostUsd ?? 0,
    expiresAt: args.expiresInHours
      ? new Date(Date.now() + args.expiresInHours * 3_600_000).toISOString()
      : null,
    createdAt: nowIso(),
    resolvedAt: null,
  };
  getDb()
    .prepare(
      `INSERT INTO approvals(id, employee_id, task_id, action, summary_en, summary_ar,
         details_json, risk, status, offer_standing_rule, est_cost_usd, expires_at,
         created_at, resolved_at)
       VALUES(@id, @employeeId, @taskId, @action, @summaryEn, @summaryAr,
         @detailsJson, @risk, @status, @offerStandingRule, @estCostUsd, @expiresAt,
         @createdAt, @resolvedAt)`,
    )
    .run({
      id: approval.id,
      employeeId: approval.employeeId,
      taskId: approval.taskId,
      action: approval.action,
      summaryEn: approval.summary.en,
      summaryAr: approval.summary.ar,
      detailsJson: JSON.stringify(approval.details),
      risk: approval.risk,
      status: approval.status,
      offerStandingRule: approval.offerStandingRule ? 1 : 0,
      estCostUsd: approval.estimatedCostUsd,
      expiresAt: approval.expiresAt,
      createdAt: approval.createdAt,
      resolvedAt: null,
    });

  audit(approval.employeeId, 'approval.requested', approval.id, { action: approval.action });
  publish({ type: 'approval', data: approval });
  const who = EMPLOYEE_BY_ID[approval.employeeId];
  recordActivity({
    kind: 'approval.requested',
    employeeId: approval.employeeId,
    taskId: approval.taskId,
    text: {
      en: `${who?.name.en ?? approval.employeeId} needs your approval: ${approval.summary.en}`,
      ar: `${who?.name.ar ?? approval.employeeId} يحتاج موافقتك: ${approval.summary.ar}`,
    },
    path: 'system',
  });
  return approval;
}

export function getApproval(approvalId: string): Approval | null {
  const row = getDb().prepare(`SELECT * FROM approvals WHERE id = ?`).get(approvalId) as
    | Record<string, any>
    | undefined;
  return row ? rowToApproval(row) : null;
}

export function listApprovals(onlyPending = false): Approval[] {
  const rows = (
    onlyPending
      ? getDb()
          .prepare(`SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at DESC`)
          .all()
      : getDb().prepare(`SELECT * FROM approvals ORDER BY created_at DESC LIMIT 100`).all()
  ) as Array<Record<string, any>>;
  return rows.map(rowToApproval);
}

/**
 * Resolve an approval. When the CEO opts in, the decision also becomes a
 * proposed standing rule so the same question is not asked forever.
 */
export function resolveApproval(
  approvalId: string,
  decision: 'approved' | 'rejected',
  makeStandingRule = false,
): Approval | null {
  const existing = getApproval(approvalId);
  if (!existing || existing.status !== 'pending') return existing;

  getDb()
    .prepare(`UPDATE approvals SET status = ?, resolved_at = ? WHERE id = ?`)
    .run(decision, nowIso(), approvalId);

  const updated = getApproval(approvalId)!;
  audit('ceo', `approval.${decision}`, approvalId, { action: updated.action });
  publish({ type: 'approval', data: updated });
  recordActivity({
    kind: 'approval.resolved',
    employeeId: updated.employeeId,
    taskId: updated.taskId,
    text: {
      en: decision === 'approved' ? `You approved: ${updated.summary.en}` : `You rejected: ${updated.summary.en}`,
      ar: decision === 'approved' ? `وافقت على: ${updated.summary.ar}` : `رفضت: ${updated.summary.ar}`,
    },
    path: 'system',
  });

  if (makeStandingRule && updated.offerStandingRule) {
    proposeMemory({
      kind: 'rule',
      text:
        decision === 'approved'
          ? `Always allow: ${updated.action} — ${updated.summary.en}`
          : `Never do: ${updated.action} — ${updated.summary.en}`,
      sourceTaskId: updated.taskId,
      confidence: 0.8,
    });
  }
  return updated;
}

/** True when a confirmed standing rule already authorises this action. */
export function standingRuleAllows(action: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 AS ok FROM memories
       WHERE status = 'confirmed' AND kind = 'rule' AND text LIKE ?`,
    )
    .get(`Always allow: ${action}%`) as { ok: number } | undefined;
  return Boolean(row);
}

export function standingRuleForbids(action: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 AS ok FROM memories
       WHERE status = 'confirmed' AND kind = 'rule' AND text LIKE ?`,
    )
    .get(`Never do: ${action}%`) as { ok: number } | undefined;
  return Boolean(row);
}

/** Lapse approval requests nobody answered, so they cannot act later by surprise. */
export function expireStaleApprovals(): number {
  const res = getDb()
    .prepare(
      `UPDATE approvals SET status = 'expired', resolved_at = ?
       WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at < ?`,
    )
    .run(nowIso(), nowIso());
  return res.changes;
}
