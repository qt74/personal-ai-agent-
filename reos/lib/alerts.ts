/**
 * Alert generation. Alerts are derived from current records and are idempotent: the
 * unique key (type, subject, due date) means re-running never duplicates an alert.
 * Resolution is automatic when the underlying condition clears.
 */
import type { PoolClient } from 'pg';

export async function refreshAlerts(client: PoolClient, organisationId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const run = async (key: string, sql: string) => {
    const result = await client.query(sql, [organisationId]);
    counts[key] = result.rowCount ?? 0;
  };

  // Leases ending within 90 days with no renewal recorded.
  await run('lease_expiring', `
    insert into alert (organisation_id, legal_entity_id, alert_type, severity, subject_table, subject_id,
                       title_en, title_ar, detail, due_date)
    select l.organisation_id, l.legal_entity_id, 'lease_expiring',
           case when l.end_date <= current_date + 30 then 'critical' else 'warning' end,
           'lease', l.id,
           'Lease ' || l.lease_no || ' ends on ' || to_char(l.end_date, 'DD Mon YYYY'),
           'ينتهي العقد ' || l.lease_no || ' بتاريخ ' || to_char(l.end_date, 'YYYY-MM-DD'),
           jsonb_build_object('unitId', l.unit_id, 'tenantId', l.tenant_party_id, 'annualRent', l.annual_rent),
           l.end_date
      from lease l
     where l.organisation_id = $1 and l.status = 'active'
       and l.end_date between current_date and current_date + 90
       and not exists (select 1 from lease r where r.renewed_from_id = l.id)
    on conflict do nothing`);

  // Charges overdue beyond the lease's grace period.
  await run('payment_overdue', `
    insert into alert (organisation_id, legal_entity_id, alert_type, severity, subject_table, subject_id,
                       title_en, title_ar, detail, due_date)
    select v.organisation_id, v.legal_entity_id, 'payment_overdue',
           case when v.due_date < current_date - 30 then 'critical' else 'warning' end,
           'rent_charge', v.rent_charge_id,
           'Overdue: ' || v.outstanding_amount || ' QAR on lease ' || l.lease_no,
           'متأخر: ' || v.outstanding_amount || ' ر.ق على العقد ' || l.lease_no,
           jsonb_build_object('outstanding', v.outstanding_amount, 'leaseId', v.lease_id),
           v.due_date
      from v_rent_charge_status v
      join lease l on l.id = v.lease_id
     where v.organisation_id = $1
       and v.settlement_status in ('overdue','partially_overdue')
       and v.due_date < current_date - l.grace_period_days
    on conflict do nothing`);

  // Cash held by an employee for more than three days without a deposit.
  await run('cash_undeposited', `
    insert into alert (organisation_id, legal_entity_id, alert_type, severity, subject_table, subject_id,
                       title_en, title_ar, detail, due_date)
    select pr.organisation_id, pr.legal_entity_id, 'cash_undeposited',
           case when pr.received_on < current_date - 7 then 'critical' else 'warning' end,
           'payment_receipt', pr.id,
           'Cash ' || pr.amount || ' QAR (receipt ' || pr.receipt_no || ') not deposited since ' || to_char(pr.received_on, 'DD Mon'),
           'نقد ' || pr.amount || ' ر.ق (إيصال ' || pr.receipt_no || ') لم يُودع منذ ' || to_char(pr.received_on, 'YYYY-MM-DD'),
           jsonb_build_object('collectedBy', pr.collected_by, 'amount', pr.amount),
           pr.received_on
      from payment_receipt pr
     where pr.organisation_id = $1 and pr.status = 'cash_in_hand'
       and pr.received_on < current_date - 3
    on conflict do nothing`);

  // Bank credits nobody has identified after five days.
  await run('bank_unmatched', `
    insert into alert (organisation_id, legal_entity_id, alert_type, severity, subject_table, subject_id,
                       title_en, title_ar, detail, due_date)
    select bt.organisation_id, ba.legal_entity_id, 'bank_unmatched', 'warning',
           'bank_transaction', bt.id,
           'Unidentified bank credit ' || bt.amount || ' QAR — ' || left(bt.description, 60),
           'إيداع بنكي غير معرّف ' || bt.amount || ' ر.ق',
           jsonb_build_object('bankAccountId', bt.bank_account_id, 'amount', bt.amount),
           bt.value_date
      from bank_transaction bt
      join bank_account ba on ba.id = bt.bank_account_id
     where bt.organisation_id = $1 and bt.amount > 0 and bt.match_status in ('unmatched','suggested')
       and bt.value_date < current_date - 5
    on conflict do nothing`);

  // Auto-resolve alerts whose condition no longer holds.
  await client.query(`
    update alert a set status = 'resolved', resolved_at = now()
     where a.organisation_id = $1 and a.status in ('open','acknowledged') and (
       (a.alert_type = 'payment_overdue' and exists (
          select 1 from v_rent_charge_status v where v.rent_charge_id = a.subject_id and v.outstanding_amount <= 0))
       or (a.alert_type = 'cash_undeposited' and exists (
          select 1 from payment_receipt pr where pr.id = a.subject_id and pr.status <> 'cash_in_hand'))
       or (a.alert_type = 'bank_unmatched' and exists (
          select 1 from bank_transaction bt where bt.id = a.subject_id and bt.match_status in ('matched','ignored')))
     )`, [organisationId]);

  return counts;
}
