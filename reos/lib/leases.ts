/**
 * Lease activation and rent charge schedules.
 *
 * The schedule is the contractual expectation: one row per amount the tenant owes,
 * generated from the lease alone. Payments never create or alter a charge — they are
 * allocated against it — so "what should have arrived" is always answerable, even when
 * nothing has been collected.
 */
import type { PoolClient } from 'pg';
import { toDecimalString, toMinor } from './money';
import { postEntry } from './ledger';

export type Frequency = 'monthly' | 'quarterly' | 'semi_annual' | 'annual' | 'one_off';

const MONTHS: Record<Frequency, number> = {
  monthly: 1, quarterly: 3, semi_annual: 6, annual: 12, one_off: 0,
};

function addMonths(date: Date, months: number): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return d;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export type ScheduledCharge = {
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  amount: string;
  chargeType: 'rent' | 'security_deposit';
};

/**
 * Builds the rent schedule for a lease. Pure function: no database access, so the
 * arithmetic is unit-testable on its own.
 */
export function buildSchedule(input: {
  startDate: string;
  endDate: string;
  rentAmount: string | number;
  paymentFrequency: Frequency;
  paymentDay?: number | null;
  securityDeposit?: string | number;
  escalationPercent?: number;
}): ScheduledCharge[] {
  const charges: ScheduledCharge[] = [];
  const start = new Date(`${input.startDate}T00:00:00Z`);
  const end = new Date(`${input.endDate}T00:00:00Z`);
  if (end <= start) throw new Error('Lease end date must be after the start date');

  const deposit = toMinor(input.securityDeposit ?? 0);
  if (deposit > 0n) {
    charges.push({
      periodStart: input.startDate,
      periodEnd: input.startDate,
      dueDate: input.startDate,
      amount: toDecimalString(deposit),
      chargeType: 'security_deposit',
    });
  }

  const step = MONTHS[input.paymentFrequency];
  const baseAmount = toMinor(input.rentAmount);

  if (step === 0) {
    charges.push({
      periodStart: input.startDate,
      periodEnd: input.endDate,
      dueDate: input.startDate,
      amount: toDecimalString(baseAmount),
      chargeType: 'rent',
    });
    return charges;
  }

  // Each period is computed from the lease start (start + n·step), never from the previous
  // period, so a 31st-of-month start does not drift to the 30th after a short month.
  let index = 0;
  let periodStart = start;

  while (periodStart < end && index < 600) {
    const nextStart = addMonths(start, (index + 1) * step);
    const periodEnd = new Date(nextStart.getTime() - 86_400_000);
    const cappedEnd = periodEnd > end ? end : periodEnd;

    // Escalation applies per completed lease year (calendar months, not 365-day blocks), compounding.
    const monthsElapsed = (periodStart.getUTCFullYear() - start.getUTCFullYear()) * 12
      + (periodStart.getUTCMonth() - start.getUTCMonth())
      - (periodStart.getUTCDate() < start.getUTCDate() ? 1 : 0);
    const yearIndex = Math.floor(monthsElapsed / 12);
    const escalation = input.escalationPercent ?? 0;
    // Escalation is applied in basis points so the result stays exact in minor units.
    const factorBp = escalation
      ? BigInt(Math.round(Math.pow(1 + escalation / 100, yearIndex) * 10_000))
      : 10_000n;
    const amount = (baseAmount * factorBp) / 10_000n;

    let dueDate = periodStart;
    if (input.paymentDay && input.paymentDay >= 1 && input.paymentDay <= 28) {
      const candidate = new Date(
        Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth(), input.paymentDay),
      );
      dueDate = candidate < periodStart ? periodStart : candidate;
    }

    charges.push({
      periodStart: iso(periodStart),
      periodEnd: iso(cappedEnd),
      dueDate: iso(dueDate),
      amount: toDecimalString(amount),
      chargeType: 'rent',
    });

    index += 1;
    periodStart = nextStart;
  }

  return charges;
}

/**
 * Activates a lease: writes its schedule, raises the receivable in the ledger and
 * marks the unit occupied. Idempotent per charge (unique on lease/type/due date).
 */
export async function activateLease(
  client: PoolClient,
  leaseId: string,
  postedBy: string | null,
): Promise<{ chargesCreated: number }> {
  const { rows } = await client.query<{
    id: string; organisation_id: string; legal_entity_id: string; property_id: string;
    unit_id: string | null; tenant_party_id: string; lease_no: string;
    start_date: Date; end_date: Date; rent_amount: string; payment_frequency: Frequency;
    payment_day: number | null; security_deposit: string; escalation_percent: string; status: string;
  }>('select * from lease where id = $1', [leaseId]);

  const lease = rows[0];
  if (!lease) throw new Error('Lease not found');

  const schedule = buildSchedule({
    startDate: iso(lease.start_date),
    endDate: iso(lease.end_date),
    rentAmount: lease.rent_amount,
    paymentFrequency: lease.payment_frequency,
    paymentDay: lease.payment_day,
    securityDeposit: lease.security_deposit,
    escalationPercent: Number(lease.escalation_percent),
  });

  let created = 0;
  for (const charge of schedule) {
    const inserted = await client.query<{ id: string }>(
      `insert into rent_charge
         (organisation_id, lease_id, charge_type, period_start, period_end, due_date, amount)
       values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (lease_id, charge_type, due_date, period_start) do nothing
       returning id`,
      [
        lease.organisation_id, lease.id, charge.chargeType, charge.periodStart,
        charge.periodEnd, charge.dueDate, charge.amount,
      ],
    );
    if (!inserted.rows[0]) continue;
    created += 1;

    await postEntry(client, {
      organisationId: lease.organisation_id,
      legalEntityId: lease.legal_entity_id,
      entryDate: charge.dueDate,
      memo: `${charge.chargeType === 'rent' ? 'Rent due' : 'Security deposit due'} — lease ${lease.lease_no}`,
      sourceKind: 'rent_charge',
      sourceId: inserted.rows[0].id,
      postedBy,
      lines: [
        {
          account: 'rentReceivable',
          debit: charge.amount,
          propertyId: lease.property_id,
          unitId: lease.unit_id,
          leaseId: lease.id,
          tenantPartyId: lease.tenant_party_id,
        },
        {
          account: charge.chargeType === 'security_deposit' ? 'depositsHeld' : 'rentalIncome',
          credit: charge.amount,
          propertyId: lease.property_id,
          unitId: lease.unit_id,
          leaseId: lease.id,
        },
      ],
    });
  }

  if (lease.status === 'draft') {
    await client.query("update lease set status = 'active' where id = $1", [lease.id]);
  }
  if (lease.unit_id) {
    await client.query("update unit set status = 'occupied' where id = $1", [lease.unit_id]);
  }

  return { chargesCreated: created };
}
