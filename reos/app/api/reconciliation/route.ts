import { NextResponse, type NextRequest } from 'next/server';
import { requireSession } from '@/lib/auth';
import { loadAccessProfile, requirePermission } from '@/lib/rbac';
import { withOrg } from '@/lib/db';
import { runReconciliation, saveReconciliationRun } from '@/lib/reconciliation';
import { recordAudit } from '@/lib/audit';
import { assertSameOrigin, backTo, clientIp, errorResponse } from '@/lib/http';
import { monthBounds } from '@/lib/queries';

const date = (v: string | null, fallback: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fallback);
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection as well as quoting.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

/** GET: reconciliation as JSON or CSV; ?export=receipts for the receipt register. */
export async function GET(request: NextRequest) {
  try {
    const session = await requireSession();
    const profile = await loadAccessProfile(session);
    requirePermission(profile, 'finance.read');
    const sp = request.nextUrl.searchParams;
    const last = monthBounds(-1);
    const entity = sp.get('entity') || null;
    if (entity) requirePermission(profile, 'finance.read', entity);
    else requirePermission(profile, 'finance.read', null);
    if (sp.get('export') || sp.get('format') === 'csv') requirePermission(profile, 'report.export', entity);

    if (sp.get('export') === 'receipts') {
      const rows = await withOrg(session.organisationId, async (c) => (await c.query(`
        select r.receipt_no, r.received_on, r.method, r.amount, rp.pipeline_status, le.code entity, l.lease_no, t.name_en tenant, u.full_name collector
          from payment_receipt r join v_receipt_pipeline rp on rp.receipt_id = r.id join legal_entity le on le.id = r.legal_entity_id
          left join lease l on l.id = r.lease_id left join tenant_party t on t.id = r.tenant_party_id left join app_user u on u.id = r.collected_by
         order by r.received_on desc`)).rows);
      await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'report.export.receipts', after: { rows: rows.length } });
      const body = toCsv([['receipt_no', 'received_on', 'method', 'amount_qar', 'bank_status', 'entity', 'lease_no', 'tenant', 'collected_by'],
        ...rows.map((r) => [r.receipt_no, r.received_on.toISOString().slice(0, 10), r.method, r.amount, r.pipeline_status, r.entity, r.lease_no, r.tenant, r.collector])]);
      return new NextResponse(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="receipts.csv"' } });
    }

    const result = await withOrg(session.organisationId, (c) => runReconciliation(c, {
      organisationId: session.organisationId, legalEntityId: entity,
      periodStart: date(sp.get('from'), last.start), periodEnd: date(sp.get('to'), last.end),
    }));
    if (sp.get('format') !== 'csv') return NextResponse.json(result);

    await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'report.export.reconciliation',
      after: { from: result.periodStart, to: result.periodEnd, entity } });
    const body = toCsv([
      ['Reconciliation', `${result.periodStart} to ${result.periodEnd}`, entity ?? 'consolidated'],
      [], ['Total', 'Amount (QAR)'],
      ['Expected', result.expectedTotal], ['Collected (recorded)', result.collectedTotal], ['Deposited (recorded)', result.depositedTotal],
      ['Bank credits', result.bankCreditTotal], ['Bank-confirmed', result.matchedTotal], ['Gap (expected - bank)', result.varianceTotal],
      ['Unexplained', result.unexplainedTotal],
      [], ['Bucket', 'Evidence', 'Count', 'Amount (QAR)'],
      ...result.buckets.map((b) => [b.labelEn, b.evidence, b.count, b.amount]),
      [], ['Data quality'], ...result.dataQuality.map((d) => [d]),
    ]);
    return new NextResponse(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="reconciliation-${result.periodStart}-${result.periodEnd}.csv"` } });
  } catch (error) {
    return errorResponse(error);
  }
}

/** POST: save a reconciliation run (sign-off record). */
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const session = await requireSession();
    const profile = await loadAccessProfile(session);
    const form = await request.formData();
    const entity = String(form.get('entity') || '') || null;
    requirePermission(profile, 'finance.reconcile', entity);
    const last = monthBounds(-1);
    const from = date(String(form.get('from')), last.start), to = date(String(form.get('to')), last.end);
    const runId = await withOrg(session.organisationId, async (c) => {
      const result = await runReconciliation(c, { organisationId: session.organisationId, legalEntityId: entity, periodStart: from, periodEnd: to });
      const id = await saveReconciliationRun(c, result, session.organisationId, session.userId);
      await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'finance.reconcile.save',
        subjectTable: 'reconciliation_run', subjectId: id, after: { from, to, entity, variance: result.varianceTotal, unexplained: result.unexplainedTotal },
        ip: clientIp(request) }, c);
      return id;
    });
    return backTo(request, '/finance/reconciliation', { from, to, ...(entity ? { entity } : {}), ok: `Run saved (${runId.slice(0, 8)}).` });
  } catch (error) {
    return errorResponse(error);
  }
}
