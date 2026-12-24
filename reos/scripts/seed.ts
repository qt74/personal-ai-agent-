/**
 * Seeds a SYNTHETIC development portfolio. Every figure it creates is generated.
 * The organisation is flagged is_synthetic = true and the interface shows a banner
 * on every page, so none of this can be mistaken for real financial information.
 *
 * Deterministic: the same seed value produces the same portfolio.
 * Usage: SEED_PASSWORD='...' npm run seed      (password printed if generated)
 */
import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool, withOrg } from '../lib/db';
import { hashPassword } from '../lib/auth';
import { ensureChartOfAccounts } from '../lib/ledger';
import { activateLease } from '../lib/leases';
import { recordReceipt, recordDeposit, recordChequeReturn } from '../lib/collections';
import { importStatement, suggestMatches, type StatementRow } from '../lib/banking';
import { refreshAlerts } from '../lib/alerts';
import { toDecimalString, toMinor } from '../lib/money';

// ------------------------------------------------------------------ deterministic RNG
let state = Number(process.env.SEED ?? 20261224);
const rand = () => { state = (state * 1664525 + 1013904223) % 4294967296; return state / 4294967296; };
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const chance = (p: number) => rand() < p;

const TODAY = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const addMonths = (d: Date, n: number) => {
  const r = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(d.getUTCDate(), last));
  return r;
};

const DISTRICTS = [
  { en: 'West Bay', ar: 'الخليج الغربي', lat: 25.3255, lng: 51.5310 },
  { en: 'The Pearl', ar: 'اللؤلؤة', lat: 25.3685, lng: 51.5510 },
  { en: 'Lusail', ar: 'لوسيل', lat: 25.4200, lng: 51.4900 },
  { en: 'Al Sadd', ar: 'السد', lat: 25.2850, lng: 51.5000 },
  { en: 'Msheireb', ar: 'مشيرب', lat: 25.2867, lng: 51.5250 },
  { en: 'Bin Mahmoud', ar: 'بن محمود', lat: 25.2810, lng: 51.5130 },
  { en: 'Fereej Bin Omran', ar: 'فريج بن عمران', lat: 25.3050, lng: 51.4960 },
  { en: 'Old Airport', ar: 'المطار القديم', lat: 25.2560, lng: 51.5600 },
  { en: 'Al Wakra', ar: 'الوكرة', lat: 25.1650, lng: 51.6000 },
  { en: 'Al Rayyan', ar: 'الريان', lat: 25.2920, lng: 51.4240 },
] as const;

const FIRST = ['Ahmed', 'Mohammed', 'Fatima', 'Aisha', 'Omar', 'Khalid', 'Sara', 'Yousef', 'Mariam', 'Ali',
  'Rajesh', 'Priya', 'John', 'Elena', 'Hassan', 'Noura', 'Tariq', 'Leila', 'Samir', 'Huda'];
const LAST = ['Al-Kuwari', 'Al-Thani', 'Hassan', 'Ibrahim', 'Nair', 'Mendoza', 'Smith', 'Haddad', 'Farouk',
  'Al-Marri', 'Qureshi', 'Rahman', 'Silva', 'Petrov', 'Khan'];
const COMPANIES = ['Gulf Trading', 'Doha Logistics', 'Pearl Consulting', 'Al Bidda Foods', 'Corniche Pharmacy',
  'Desert Rose Salon', 'Qatar Tech Services', 'Sealine Travel', 'Katara Optics', 'Lusail Fitness'];

type UnitRow = { id: string; propertyId: string; entityId: string; type: string; rent: number; bedrooms: number | null };

async function main() {
  // Listing and creating organisations needs the provisioning flag (RLS, migration 0013).
  const provision = async <T extends import('pg').QueryResultRow>(sql: string, values: unknown[] = []) => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query("select set_config('app.provisioning', 'on', true)");
      const r = await c.query<T>(sql, values);
      await c.query('commit');
      return r;
    } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
  };
  const existing = await provision("select id from organisation where is_synthetic = true limit 1");
  if (existing.rows[0]) {
    console.log('A synthetic organisation already exists. Run "npm run db:reset" first to rebuild it.');
    await pool.end();
    return;
  }

  const password = process.env.SEED_PASSWORD ?? randomBytes(12).toString('base64url');
  const passwordHash = await hashPassword(password);

  const { rows: orgRows } = await provision<{ id: string }>(
    `insert into organisation (name, name_ar, is_synthetic)
     values ('Synthetic Demo Portfolio', 'محفظة تجريبية (بيانات غير حقيقية)', true) returning id`,
  );
  const orgId = orgRows[0].id;
  const started = Date.now();

  await withOrg(orgId, async (c) => {
    await ensureChartOfAccounts(c, orgId);

    // ---------------------------------------------------------------- entities
    const entities: { id: string; code: string }[] = [];
    for (const [code, en, ar, type] of [
      ['PERS', 'Personal Holdings', 'الأملاك الشخصية', 'individual'],
      ['COA', 'Company A Real Estate W.L.L.', 'الشركة أ للعقارات ذ.م.م', 'company'],
      ['COB', 'Company B Investments W.L.L.', 'الشركة ب للاستثمار ذ.م.م', 'company'],
    ] as const) {
      const { rows } = await c.query<{ id: string }>(
        `insert into legal_entity (organisation_id, code, name_en, name_ar, entity_type, registration_no)
         values ($1,$2,$3,$4,$5,$6) returning id`,
        [orgId, code, en, ar, type, type === 'company' ? `CR-SYN-${int(10000, 99999)}` : null],
      );
      entities.push({ id: rows[0].id, code });
    }

    // ---------------------------------------------------------------- users
    const users: Record<string, string> = {};
    const staff: Array<[string, string, string, string | null]> = [
      ['owner', 'owner@example.test', 'Portfolio Owner', null],
      ['controller', 'controller@example.test', 'Financial Controller', null],
      ['accountant1', 'accountant1@example.test', 'Accountant — Company A', 'COA'],
      ['accountant2', 'accountant2@example.test', 'Accountant — Personal & B', null],
      ['pm', 'pm@example.test', 'Property Manager', null],
      ['leasing', 'leasing@example.test', 'Leasing Agent', null],
      ['maintmgr', 'maintenance@example.test', 'Maintenance Manager', null],
      ['tech', 'technician@example.test', 'Technician', null],
      ['support', 'support@example.test', 'Customer Support', null],
      ['auditor', 'auditor@example.test', 'External Auditor', null],
    ];
    const roleOf: Record<string, string> = {
      owner: 'owner', controller: 'financial_controller', accountant1: 'accountant', accountant2: 'accountant',
      pm: 'property_manager', leasing: 'leasing_agent', maintmgr: 'maintenance_manager', tech: 'technician',
      support: 'support', auditor: 'auditor',
    };
    for (const [key, email, name, entityCode] of staff) {
      const { rows } = await c.query<{ id: string }>(
        `insert into app_user (organisation_id, email, full_name, password_hash, mfa_enforced)
         values ($1,$2,$3,$4,$5) returning id`,
        [orgId, email, name, passwordHash, key === 'owner' || key === 'controller'],
      );
      users[key] = rows[0].id;
      const entityId = entityCode ? entities.find((e) => e.code === entityCode)!.id : null;
      await c.query(
        'insert into user_role_grant (user_id, role_code, legal_entity_id) values ($1,$2,$3)',
        [rows[0].id, roleOf[key], entityId],
      );
    }

    // ---------------------------------------------------------------- bank accounts
    const banks: Record<string, string> = {};
    for (const [entityCode, bank, name, last4] of [
      ['PERS', 'QNB', 'Qatar National Bank', '4417'],
      ['COA', 'QIB', 'Qatar Islamic Bank', '9021'],
      ['COB', 'CBQ', 'Commercial Bank of Qatar', '3380'],
      ['COB', 'DOHA', 'Doha Bank', '7712'],
    ] as const) {
      const entity = entities.find((e) => e.code === entityCode)!;
      const { rows } = await c.query<{ id: string }>(
        `insert into bank_account (organisation_id, legal_entity_id, bank_code, bank_name, account_name,
                                   account_last4, feed_kind, feed_status)
         values ($1,$2,$3,$4,$5,$6,'file','not_connected') returning id`,
        [orgId, entity.id, bank, name, `${entityCode} operating account`, last4],
      );
      if (!banks[entity.id]) banks[entity.id] = rows[0].id;
    }

    // ---------------------------------------------------------------- properties & units
    const units: UnitRow[] = [];
    const propertyIds: string[] = [];
    const plan: Array<[string, number]> = [
      ['residential_building', 14], ['commercial_complex', 5], ['villa', 8], ['retail_shop', 4],
      ['office', 4], ['apartment', 4], ['land', 2], ['short_term_rental', 2],
    ];
    let pNo = 1;
    for (const [category, count] of plan) {
      for (let i = 0; i < count; i += 1) {
        const d = pick(DISTRICTS);
        const entity = entities[pNo % 3];
        const ref = `P-${String(pNo).padStart(4, '0')}`;
        const nameEn = category === 'villa' ? `${d.en} Villa ${i + 1}`
          : category === 'land' ? `${d.en} Plot ${i + 1}`
          : `${d.en} ${category.replace(/_/g, ' ').replace(/\b\w/g, (s) => s.toUpperCase())} ${i + 1}`;
        const { rows } = await c.query<{ id: string }>(
          `insert into property (organisation_id, legal_entity_id, reference, name_en, name_ar, category,
                                 district, city, latitude, longitude, built_area_sqm, year_built,
                                 acquisition_date, acquisition_cost, notes)
           values ($1,$2,$3,$4,$5,$6,$7,'Doha',$8,$9,$10,$11,$12,$13,'SYNTHETIC — generated for development')
           returning id`,
          [orgId, entity.id, ref, nameEn, `${d.ar} — ${i + 1}`, category, d.en,
           (d.lat + (rand() - 0.5) * 0.02).toFixed(6), (d.lng + (rand() - 0.5) * 0.02).toFixed(6),
           int(300, 9000), int(1995, 2023), iso(addDays(TODAY, -int(800, 6000))),
           toDecimalString(BigInt(int(2_000_000, 45_000_000)) * 100n)],
        );
        const propertyId = rows[0].id;
        propertyIds.push(propertyId);
        pNo += 1;

        const spec: { n: number; type: string; rent: [number, number]; beds?: [number, number] } =
          category === 'residential_building' ? { n: int(8, 24), type: 'apartment', rent: [4500, 14000], beds: [1, 3] }
          : category === 'commercial_complex' ? { n: int(10, 20), type: pick(['shop', 'office'] as const), rent: [9000, 40000] }
          : category === 'villa' ? { n: 1, type: 'villa', rent: [14000, 32000], beds: [4, 6] }
          : category === 'retail_shop' ? { n: int(2, 6), type: 'shop', rent: [8000, 25000] }
          : category === 'office' ? { n: int(4, 10), type: 'office', rent: [7000, 30000] }
          : category === 'apartment' ? { n: 1, type: 'apartment', rent: [6000, 16000], beds: [1, 3] }
          : category === 'land' ? { n: 1, type: 'land_plot', rent: [15000, 60000] }
          : { n: int(3, 6), type: 'studio', rent: [5000, 9000], beds: [0, 1] };

        for (let u = 1; u <= spec.n; u += 1) {
          const rent = Math.round(int(spec.rent[0], spec.rent[1]) / 100) * 100;
          const bedrooms = spec.beds ? int(spec.beds[0], spec.beds[1]) : null;
          const code = spec.n === 1 ? 'MAIN' : `${Math.ceil(u / 4)}${String(((u - 1) % 4) + 1).padStart(2, '0')}`;
          const { rows: ur } = await c.query<{ id: string }>(
            `insert into unit (organisation_id, property_id, code, unit_type, floor, bedrooms, bathrooms,
                               area_sqm, market_rent, furnishing, amenities)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
            [orgId, propertyId, code, spec.type, spec.n === 1 ? 0 : Math.ceil(u / 4), bedrooms,
             bedrooms === null ? null : Math.max(1, bedrooms), int(40, 600), rent,
             pick(['unfurnished', 'semi_furnished', 'furnished'] as const),
             JSON.stringify(pick([['parking', 'security'], ['pool', 'gym', 'parking'], ['parking'], ['central_ac', 'parking', 'maid_room']]))],
          );
          units.push({ id: ur[0].id, propertyId, entityId: entity.id, type: spec.type, rent, bedrooms });
        }
      }
    }
    console.log(`  ${propertyIds.length} properties, ${units.length} units`);

    // ---------------------------------------------------------------- leases
    let leaseNo = 1, receiptNo = 1, chequeNo = 100200;
    const statements = new Map<string, StatementRow[]>();
    const addStatement = (bankId: string, row: StatementRow) => {
      const list = statements.get(bankId) ?? [];
      list.push(row);
      statements.set(bankId, list);
    };
    const cashByCollector = new Map<string, { id: string; entityId: string; amount: bigint; on: Date }[]>();
    let leaseCount = 0;

    for (const unit of units) {
      if (!chance(0.86)) continue;
      const isCompany = unit.type === 'shop' || unit.type === 'office' || chance(0.1);
      const name = isCompany ? `${pick(COMPANIES)} W.L.L.` : `${pick(FIRST)} ${pick(LAST)}`;
      const { rows: tr } = await c.query<{ id: string }>(
        `insert into tenant_party (organisation_id, party_type, name_en, email, phone, notes)
         values ($1,$2,$3,$4,$5,'SYNTHETIC') returning id`,
        [orgId, isCompany ? 'company' : 'individual', name,
         `tenant${leaseNo}@example.test`, `+974 5${int(1000000, 9999999)}`],
      );
      const tenantId = tr[0].id;

      const start = addDays(TODAY, -int(15, 340));
      const end = addDays(addMonths(start, 12), -1);
      const frequency = isCompany && chance(0.5) ? 'quarterly' : 'monthly';
      const rentPer = frequency === 'quarterly' ? unit.rent * 3 : unit.rent;
      const method = frequency === 'quarterly' || chance(0.25) ? 'cheque' : chance(0.75) ? 'bank_transfer' : 'cash';

      const { rows: lr } = await c.query<{ id: string }>(
        `insert into lease (organisation_id, legal_entity_id, property_id, unit_id, tenant_party_id, lease_no,
                            start_date, end_date, rent_amount, payment_frequency, payment_day,
                            security_deposit, grace_period_days, created_by, notes)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,1,$11,5,$12,'SYNTHETIC') returning id`,
        [orgId, unit.entityId, unit.propertyId, unit.id, tenantId, `L-${String(leaseNo).padStart(5, '0')}`,
         iso(start), iso(end), rentPer, frequency, unit.rent, users.leasing],
      );
      const leaseId = lr[0].id;
      leaseNo += 1;
      leaseCount += 1;
      await activateLease(c, leaseId, users.leasing);

      const { rows: charges } = await c.query<{ id: string; due_date: Date; amount: string; charge_type: string }>(
        'select id, due_date, amount, charge_type from rent_charge where lease_id = $1 order by due_date',
        [leaseId],
      );
      const bankId = banks[unit.entityId];
      const collector = unit.entityId === entities[1].id ? users.accountant1 : users.accountant2;

      for (const charge of charges) {
        const due = charge.due_date;
        // Post-dated cheques are handed over at signing for every rent instalment.
        let chequeId: string | null = null;
        if (method === 'cheque' && charge.charge_type === 'rent') {
          const { rows: cr } = await c.query<{ id: string }>(
            `insert into cheque (organisation_id, lease_id, tenant_party_id, cheque_number, drawer_name,
                                 drawer_bank, cheque_date, amount, custody_user_id, bank_account_id)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
            [orgId, leaseId, tenantId, String(chequeNo++), name, pick(['QNB', 'QIB', 'CBQ', 'Dukhan Bank', 'HSBC Qatar']),
             iso(due), charge.amount, collector, bankId],
          );
          chequeId = cr[0].id;
        }
        if (due > TODAY) continue;

        const daysSinceDue = Math.round((TODAY.getTime() - due.getTime()) / 86_400_000);
        const payProbability = daysSinceDue < 7 ? 0.6 : 0.93;
        if (!chance(payProbability)) continue;   // overdue: nothing collected

        const chargeMethod = charge.charge_type === 'security_deposit' && method === 'cheque' ? 'bank_transfer' : method;
        const receivedOn = chargeMethod === 'cheque' ? due : addDays(due, int(0, 4));
        if (receivedOn > TODAY) continue;
        const partial = chargeMethod === 'cash' && chance(0.08);
        const amount = partial ? toDecimalString(toMinor(charge.amount) / 2n) : charge.amount;
        const rNo = `R-${String(receiptNo++).padStart(6, '0')}`;

        const receiptId = await recordReceipt(c, {
          organisationId: orgId, legalEntityId: unit.entityId, leaseId, tenantPartyId: tenantId,
          receiptNo: rNo, method: chargeMethod as 'cash' | 'cheque' | 'bank_transfer',
          amount, receivedOn: iso(receivedOn), collectedBy: collector, chequeId,
          bankAccountId: chargeMethod === 'bank_transfer' ? bankId : null, createdBy: collector,
          allocations: [{ rentChargeId: charge.id, amount }],
        });

        if (chargeMethod === 'bank_transfer') {
          const withRef = chance(0.7);
          addStatement(bankId, {
            valueDate: iso(receivedOn), amount,
            description: withRef ? `IBFT ${name.toUpperCase()} ${rNo}` : `INWARD TRF ${name.toUpperCase()}`,
            reference: withRef ? rNo : null,
          });
        } else if (chargeMethod === 'cheque' && chequeId) {
          await c.query("update cheque set status = 'deposited', deposited_on = $2 where id = $1", [chequeId, iso(due)]);
          await c.query("update payment_receipt set status = 'deposited' where id = $1", [receiptId]);
          if (daysSinceDue >= 3) {
            if (chance(0.035)) {
              await recordChequeReturn(c, {
                chequeId, returnedOn: iso(addDays(due, 3)), actorUserId: users.controller,
                reason: pick(['Insufficient funds', 'Signature mismatch', 'Account closed']),
              });
            } else {
              addStatement(bankId, {
                valueDate: iso(addDays(due, 2)), amount,
                description: `CHQ DEP CLEARING ${String(chequeNo - 1 === 0 ? '' : '')}`.trim() + ` CHQ NO ${(await c.query<{ cheque_number: string }>('select cheque_number from cheque where id = $1', [chequeId])).rows[0].cheque_number}`,
                reference: null,
              });
            }
          }
        } else if (chargeMethod === 'cash') {
          const list = cashByCollector.get(collector) ?? [];
          list.push({ id: receiptId, entityId: unit.entityId, amount: toMinor(amount), on: receivedOn });
          cashByCollector.set(collector, list);
        }
      }
    }
    console.log(`  ${leaseCount} leases activated`);

    // Cash: deposited weekly per entity, except recent cash and one employee's held batch.
    let depositNo = 1;
    for (const [collector, receipts] of cashByCollector) {
      const groups = new Map<string, typeof receipts>();
      for (const r of receipts) {
        const week = `${r.entityId}:${Math.floor(r.on.getTime() / (7 * 86_400_000))}`;
        groups.set(week, [...(groups.get(week) ?? []), r]);
      }
      for (const group of groups.values()) {
        const latest = group.reduce((m, r) => (r.on > m ? r.on : m), group[0].on);
        const depositDate = addDays(latest, 2);
        const heldBack = collector === users.accountant2 && chance(0.12);
        if (depositDate > TODAY || heldBack) continue;      // stays as cash in hand
        const ref = `DS-${String(depositNo++).padStart(5, '0')}`;
        const entityId = group[0].entityId;
        await recordDeposit(c, {
          organisationId: orgId, legalEntityId: entityId, bankAccountId: banks[entityId],
          depositedOn: iso(depositDate), receiptIds: group.map((r) => r.id), depositRef: ref, depositedBy: collector,
        });
        const total = group.reduce((t, r) => t + r.amount, 0n);
        // A small number of deposits land short at the bank — the kind of gap the engine must surface.
        const shortBy = chance(0.04) ? 50_000n : 0n;
        addStatement(banks[entityId], {
          valueDate: iso(depositDate), amount: toDecimalString(total - shortBy),
          description: `CASH DEPOSIT ${chance(0.8) ? ref : 'BRANCH'}`, reference: null,
        });
      }
    }

    // Credits nobody can identify, and operating expenses paid from the bank.
    for (const entity of entities) {
      for (let i = 0; i < 2; i += 1) {
        addStatement(banks[entity.id], {
          valueDate: iso(addDays(TODAY, -int(6, 60))), amount: toDecimalString(BigInt(int(2000, 18000)) * 100n),
          description: pick(['TRF FROM 0001239981', 'CASH DEP ATM 4410', 'INWARD REMITTANCE REF 88231']),
          reference: null,
        });
      }
    }
    const expenseCats = ['maintenance', 'utilities', 'cleaning', 'security', 'insurance', 'government_fees'] as const;
    for (let i = 0; i < 120; i += 1) {
      const propertyId = pick(propertyIds);
      const { rows: pr } = await c.query<{ legal_entity_id: string }>('select legal_entity_id from property where id = $1', [propertyId]);
      const entityId = pr[0].legal_entity_id;
      const amount = toDecimalString(BigInt(int(300, 25000)) * 100n);
      const date = addDays(TODAY, -int(1, 330));
      const category = pick(expenseCats);
      const vendor = pick(['Al Jazeera Facilities', 'Kahramaa', 'Ooredoo', 'Doha Cleaning Co.', 'G4S Qatar', 'QIC Insurance']);
      const { rows: er } = await c.query<{ id: string }>(
        `insert into expense (organisation_id, legal_entity_id, property_id, category, vendor_name, description,
                              expense_date, amount, payment_status, paid_on, bank_account_id, approved_by)
         values ($1,$2,$3,$4,$5,'SYNTHETIC',$6,$7,'paid',$6,$8,$9) returning id`,
        [orgId, entityId, propertyId, category, vendor, iso(date), amount, banks[entityId], users.controller],
      );
      const { postEntry } = await import('../lib/ledger');
      const entryId = await postEntry(c, {
        organisationId: orgId, legalEntityId: entityId, entryDate: iso(date), memo: `${category} — ${vendor}`,
        sourceKind: 'expense', sourceId: er[0].id, postedBy: users.controller,
        lines: [
          { account: 'operatingExpense', debit: amount, propertyId },
          { account: 'bank', credit: amount, bankAccountId: banks[entityId] },
        ],
      });
      await c.query('update expense set journal_entry_id = $2 where id = $1', [er[0].id, entryId]);
      addStatement(banks[entityId], { valueDate: iso(date), amount: `-${amount}`, description: `PAYMENT ${vendor.toUpperCase()}`, reference: er[0].id.slice(0, 8) });
    }

    // ---------------------------------------------------------------- bank statements
    for (const [bankId, rows] of statements) {
      rows.sort((a, b) => a.valueDate.localeCompare(b.valueDate));
      await importStatement(c, {
        organisationId: orgId, bankAccountId: bankId, source: 'csv', rows,
        importedBy: users.controller, notes: 'SYNTHETIC statement generated by the seed script',
      });
    }
    const matchResult = await suggestMatches(c, { organisationId: orgId, windowDays: 7 });
    console.log(`  bank matching: ${matchResult.proposed} proposed, ${matchResult.autoConfirmed} auto-confirmed`);

    // ---------------------------------------------------------------- operations & marketplace
    await seedOperations(c, orgId, units, users);
    const alerts = await refreshAlerts(c, orgId);
    console.log('  alerts:', alerts);
  });

  console.log(`\nSynthetic portfolio created in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
  console.log('Sign in as owner@example.test (other roles: controller@, accountant1@, accountant2@, pm@, leasing@,');
  console.log('maintenance@, technician@, support@, auditor@ — all @example.test).');
  if (!process.env.SEED_PASSWORD) console.log(`Generated development password: ${password}`);
  await pool.end();
}

async function seedOperations(c: PoolClient, orgId: string, units: UnitRow[], users: Record<string, string>) {
  const vendors: string[] = [];
  for (const [name, trade] of [['Al Jazeera Facilities', 'general'], ['CoolAir Qatar', 'ac_hvac'], ['Spark Electrical', 'electrical'], ['AquaFix Plumbing', 'plumbing']]) {
    const { rows } = await c.query<{ id: string }>(
      'insert into vendor (organisation_id, name, trade, rating) values ($1,$2,$3,$4) returning id',
      [orgId, name, trade, (3.5 + rand() * 1.5).toFixed(1)],
    );
    vendors.push(rows[0].id);
  }
  const occupied = await c.query<{ id: string; property_id: string; lease_id: string }>(
    `select u.id, u.property_id, l.id as lease_id from unit u join lease l on l.unit_id = u.id and l.status = 'active'
      where u.organisation_id = $1 limit 400`, [orgId]);
  const titles: Record<string, string[]> = {
    plumbing: ['Leaking kitchen tap', 'Blocked bathroom drain', 'Water heater not working'],
    electrical: ['Power socket sparking', 'Lights flickering in hall'],
    ac_hvac: ['AC not cooling', 'AC unit noisy', 'AC water leak'],
    appliance: ['Washing machine fault'], pest: ['Cockroaches in kitchen'], elevator: ['Lift stuck on floor 3'],
  };
  for (let i = 0; i < 70; i += 1) {
    const u = pick(occupied.rows);
    const category = pick(Object.keys(titles));
    const status = pick(['new', 'triaged', 'assigned', 'in_progress', 'completed', 'completed', 'verified'] as const);
    const created = addDays(TODAY, -int(0, 120));
    const priority = category === 'elevator' ? 'emergency' : pick(['low', 'normal', 'normal', 'high'] as const);
    const { rows } = await c.query<{ id: string }>(
      `insert into maintenance_request (organisation_id, property_id, unit_id, lease_id, channel, category,
                                        priority, title, status, sla_due_at, created_at, closed_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
      [orgId, u.property_id, u.id, u.lease_id, pick(['portal', 'phone', 'whatsapp'] as const), category, priority,
       pick(titles[category]), status,
       addDays(created, priority === 'emergency' ? 0.17 : priority === 'high' ? 1 : 3), created,
       status === 'completed' || status === 'verified' ? addDays(created, int(1, 6)) : null],
    );
    if (status !== 'new' && status !== 'triaged') {
      await c.query(
        `insert into work_order (organisation_id, request_id, assigned_user_id, vendor_id, scheduled_for,
                                 completed_at, labour_cost, parts_cost, tenant_confirmed)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [orgId, rows[0].id, users.tech, chance(0.5) ? pick(vendors) : null, addDays(created, 1),
         status === 'completed' || status === 'verified' ? addDays(created, int(1, 6)) : null,
         int(100, 900), int(0, 1500), status === 'verified'],
      );
    }
  }

  // Listings for every vacant unit; most published.
  const vacant = await c.query<{ id: string; code: string; unit_type: string; bedrooms: number | null; market_rent: string;
    name_en: string; district: string }>(
    `select u.id, u.code, u.unit_type, u.bedrooms, u.market_rent, p.name_en, p.district
       from unit u join property p on p.id = u.property_id
      where u.organisation_id = $1 and u.status = 'vacant' and u.unit_type <> 'land_plot'`, [orgId]);
  for (const v of vacant.rows) {
    const beds = v.bedrooms === null ? '' : v.bedrooms === 0 ? 'Studio ' : `${v.bedrooms}-bedroom `;
    const kind = v.unit_type === 'apartment' || v.unit_type === 'studio' ? 'apartment' : v.unit_type;
    const titleEn = `${beds}${kind} for rent in ${v.district}`.replace(/^\w/, (s) => s.toUpperCase());
    const slug = `${titleEn}-${v.code}-${v.id.slice(0, 6)}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const arKind: Record<string, string> = { apartment: 'شقة', villa: 'فيلا', shop: 'محل', office: 'مكتب', warehouse: 'مستودع' };
    await c.query(
      `insert into listing (organisation_id, unit_id, slug, title_en, title_ar, description_en, description_ar,
                            asking_rent, available_from, is_published, published_at, min_lease_months)
       values ($1,$2,$3,$4,$5,$6,$7,$8,current_date,$9,case when $9 then now() end,12)`,
      [orgId, v.id, slug, titleEn, `${arKind[kind] ?? 'وحدة'} للإيجار في ${v.district}`,
       `${titleEn} at ${v.name_en}. Unit ${v.code}. Synthetic listing generated for development.`,
       `وحدة ${v.code} في ${v.name_en}. إعلان تجريبي لأغراض التطوير.`,
       v.market_rent, chance(0.85)],
    );
  }

  // Enquiries and market comparables (comparables labelled as synthetic owner-provided data).
  for (let i = 0; i < 40; i += 1) {
    await c.query(
      `insert into enquiry (organisation_id, name, email, phone, preferred_lang, message, channel, status, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [orgId, `${pick(FIRST)} ${pick(LAST)}`, `lead${i}@example.test`, `+974 3${int(1000000, 9999999)}`,
       pick(['en', 'ar'] as const), pick(['Is this still available?', 'Can I view it this week?', 'Is the rent negotiable?']),
       pick(['web', 'whatsapp', 'phone'] as const), pick(['new', 'new', 'contacted', 'viewing_booked', 'won', 'lost'] as const),
       addDays(TODAY, -int(0, 45))],
    );
  }
  for (const d of DISTRICTS) {
    for (const beds of [1, 2, 3]) {
      for (let k = 0; k < 4; k += 1) {
        await c.query(
          `insert into market_comparable (organisation_id, source_kind, source_name, district, property_type,
                                          bedrooms, area_sqm, rent_amount, rent_period, observed_on, notes)
           values ($1,'owner_provided','SYNTHETIC sample — not market data',$2,'apartment',$3,$4,$5,'month',$6,
                   'Generated for development. Replace with an authorised data source before relying on it.')`,
          [orgId, d.en, beds, 50 + beds * 40 + int(0, 30), Math.round((3500 + beds * 2800 + int(-800, 2500)) / 100) * 100,
           iso(addDays(TODAY, -int(5, 150)))],
        );
      }
    }
  }
}

main().catch(async (error) => {
  console.error(error);
  await pool.end();
  process.exit(1);
});
