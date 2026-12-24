/** Read models used by pages. All run inside the organisation's RLS scope. */
import type { PoolClient } from 'pg';

export function monthBounds(offset = 0, today = new Date()) {
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1));
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset + 1, 0));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** `entityIds` null = all entities; otherwise restricted to the listed ones. */
export async function portfolioMetrics(c: PoolClient, orgId: string, entityIds: string[] | null) {
  const p = [orgId, entityIds];
  const ef = (col: string) => `($2::uuid[] is null or ${col} = any($2::uuid[]))`;
  const one = async <T,>(sql: string) => (await c.query(sql, p)).rows[0] as T;

  const units = await one<{ properties: string; units: string; occupied: string; vacant: string }>(`
    select count(distinct p.id) properties, count(u.id) units,
           count(u.id) filter (where u.status = 'occupied') occupied,
           count(u.id) filter (where u.status = 'vacant') vacant
      from property p left join unit u on u.property_id = p.id and u.status <> 'not_rentable'
     where p.organisation_id = $1 and ${ef('p.legal_entity_id')}`);

  const leases = await one<{ active: string; expiring: string }>(`
    select count(*) filter (where status = 'active') active,
           count(*) filter (where status = 'active' and end_date <= current_date + 90) expiring
      from lease where organisation_id = $1 and ${ef('legal_entity_id')}`);

  const money = await one<{ outstanding: string; returned: string; returned_count: string; cash: string; cash_count: string;
    expenses_ytd: string; income_ytd: string }>(`
    select
      (select coalesce(sum(outstanding_amount),0) from v_rent_charge_status
        where organisation_id = $1 and due_date <= current_date and outstanding_amount > 0
          and settlement_status <> 'void' and ${ef('legal_entity_id')}) outstanding,
      (select coalesce(sum(c.amount),0) from cheque c join lease l on l.id = c.lease_id
        where c.organisation_id = $1 and c.status = 'returned' and ${ef('l.legal_entity_id')}) returned,
      (select count(*) from cheque c join lease l on l.id = c.lease_id
        where c.organisation_id = $1 and c.status = 'returned' and ${ef('l.legal_entity_id')}) returned_count,
      (select coalesce(sum(amount),0) from payment_receipt
        where organisation_id = $1 and status = 'cash_in_hand' and ${ef('legal_entity_id')}) cash,
      (select count(*) from payment_receipt
        where organisation_id = $1 and status = 'cash_in_hand' and ${ef('legal_entity_id')}) cash_count,
      (select coalesce(sum(amount),0) from expense
        where organisation_id = $1 and expense_date >= date_trunc('year', current_date) and ${ef('legal_entity_id')}) expenses_ytd,
      (select coalesce(sum(rc.amount),0) from rent_charge rc join lease l on l.id = rc.lease_id
        where rc.organisation_id = $1 and rc.charge_type = 'rent' and not rc.is_void
          and rc.due_date >= date_trunc('year', current_date) and rc.due_date <= current_date
          and ${ef('l.legal_entity_id')}) income_ytd`);

  const byEntity = (await c.query<{ id: string; code: string; name_en: string; name_ar: string | null; units: string; occupied: string;
    annual_rent: string; outstanding: string }>(`
    select le.id, le.code, le.name_en, le.name_ar,
           (select count(*) from unit u join property p on p.id = u.property_id where p.legal_entity_id = le.id) units,
           (select count(*) from unit u join property p on p.id = u.property_id where p.legal_entity_id = le.id and u.status = 'occupied') occupied,
           (select coalesce(sum(annual_rent),0) from lease l where l.legal_entity_id = le.id and l.status = 'active') annual_rent,
           (select coalesce(sum(outstanding_amount),0) from v_rent_charge_status v
             where v.legal_entity_id = le.id and v.due_date <= current_date and v.outstanding_amount > 0) outstanding
      from legal_entity le where le.organisation_id = $1 and ${ef('le.id')} order by le.code`, p)).rows;

  const byCategory = (await c.query<{ category: string; units: string; occupied: string }>(`
    select p.category, count(u.id) units, count(u.id) filter (where u.status = 'occupied') occupied
      from property p join unit u on u.property_id = p.id
     where p.organisation_id = $1 and ${ef('p.legal_entity_id')}
     group by p.category order by count(u.id) desc`, p)).rows;

  const collectorRisk = (await c.query<{ full_name: string; cash: string; receipts: string; oldest: Date }>(`
    select u.full_name, sum(pr.amount) cash, count(*) receipts, min(pr.received_on) oldest
      from payment_receipt pr join app_user u on u.id = pr.collected_by
     where pr.organisation_id = $1 and pr.status in ('cash_in_hand','collected') and ${ef('pr.legal_entity_id')}
     group by u.full_name order by sum(pr.amount) desc`, p)).rows;

  const alerts = (await c.query<{ id: string; alert_type: string; severity: string; title_en: string; title_ar: string | null; due_date: Date | null }>(`
    select id, alert_type, severity, title_en, title_ar, due_date from alert
     where organisation_id = $1 and status = 'open' and ($2::uuid[] is null or legal_entity_id = any($2::uuid[]))
     order by case severity when 'critical' then 0 when 'warning' then 1 else 2 end, due_date nulls last
     limit 8`, p)).rows;

  const alertCounts = (await c.query<{ alert_type: string; severity: string; n: string }>(`
    select alert_type, severity, count(*) n from alert
     where organisation_id = $1 and status = 'open' and ($2::uuid[] is null or legal_entity_id = any($2::uuid[]))
     group by 1, 2`, p)).rows;

  return { units, leases, money, byEntity, byCategory, collectorRisk, alerts, alertCounts };
}
