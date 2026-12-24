-- 0003_finance.sql — double-entry ledger, collections, banking and reconciliation.
--
-- Money rules enforced here, not in application code:
--   * every journal entry must balance (constraint trigger, deferred to commit);
--   * posted journal lines are immutable — corrections are reversal entries;
--   * "collected" never implies "deposited", and "deposited" never implies
--     "matched to a bank transaction". Each is a separate, evidence-backed step.

-- ------------------------------------------------------------------ chart of accounts
create table gl_account (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  code            text not null,
  name_en         text not null,
  name_ar         text,
  account_type    text not null check (account_type in ('asset','liability','equity','income','expense')),
  normal_balance  text not null check (normal_balance in ('debit','credit')),
  is_cash         boolean not null default false,   -- cash/bank accounts
  is_active       boolean not null default true,
  parent_id       uuid references gl_account(id),
  unique (organisation_id, code)
);

-- ------------------------------------------------------------------ bank accounts
create table bank_account (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  legal_entity_id uuid not null references legal_entity(id) on delete restrict,
  bank_code       text not null check (bank_code in ('QNB','QIB','CBQ','DOHA','MASRAF','ABQ','OTHER')),
  bank_name       text not null,
  account_name    text not null,
  iban            text,
  account_last4   text,
  currency        char(3) not null default 'QAR',
  gl_account_id   uuid references gl_account(id),
  -- How transactions reach this account. 'manual' and 'file' need no credentials.
  feed_kind       text not null default 'file' check (feed_kind in ('manual','file','open_banking','bank_api')),
  feed_status     text not null default 'not_connected' check (feed_status in
                    ('not_connected','pending_authorisation','connected','error','revoked')),
  feed_last_sync  timestamptz,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now()
);
create unique index bank_account_unique_idx on bank_account
  (organisation_id, legal_entity_id, bank_code, coalesce(iban, account_last4, account_name));
create index bank_account_entity_idx on bank_account (legal_entity_id);

alter table cheque add constraint cheque_bank_account_fk
  foreign key (bank_account_id) references bank_account(id) on delete set null;

-- ------------------------------------------------------------------ journal
create table journal_entry (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  legal_entity_id uuid not null references legal_entity(id) on delete restrict,
  entry_no        bigserial,
  entry_date      date not null,
  memo            text,
  source_kind     text not null check (source_kind in
                    ('rent_charge','payment_receipt','cash_deposit','bank_transaction',
                     'cheque_return','expense','adjustment','opening_balance','reversal')),
  source_id       uuid,
  reversal_of_id  uuid references journal_entry(id),
  posted_by       uuid references app_user(id),
  posted_at       timestamptz not null default now(),
  currency        char(3) not null default 'QAR'
);
create index journal_entry_entity_date_idx on journal_entry (legal_entity_id, entry_date);
create index journal_entry_source_idx on journal_entry (source_kind, source_id);

create table journal_line (
  id              uuid primary key default gen_random_uuid(),
  entry_id        uuid not null references journal_entry(id) on delete restrict,
  line_no         integer not null,
  gl_account_id   uuid not null references gl_account(id) on delete restrict,
  debit           numeric(18,2) not null default 0 check (debit  >= 0),
  credit          numeric(18,2) not null default 0 check (credit >= 0),
  property_id     uuid references property(id),
  unit_id         uuid references unit(id),
  lease_id        uuid references lease(id),
  tenant_party_id uuid references tenant_party(id),
  bank_account_id uuid references bank_account(id),
  description     text,
  constraint journal_line_one_side check ((debit > 0) <> (credit > 0)),
  unique (entry_id, line_no)
);
create index journal_line_entry_idx   on journal_line (entry_id);
create index journal_line_account_idx on journal_line (gl_account_id);
create index journal_line_property_idx on journal_line (property_id);

-- Entries must balance. Checked at commit so a multi-statement insert is legal.
create or replace function journal_entry_balanced() returns trigger language plpgsql as $$
declare
  d numeric(18,2);
  c numeric(18,2);
  n integer;
begin
  select coalesce(sum(debit),0), coalesce(sum(credit),0), count(*)
    into d, c, n
    from journal_line where entry_id = coalesce(new.entry_id, old.entry_id);
  if n = 0 then
    return null;                       -- entry fully removed (only possible pre-commit)
  end if;
  if d <> c then
    raise exception 'journal entry % does not balance: debits %, credits %',
      coalesce(new.entry_id, old.entry_id), d, c;
  end if;
  if n < 2 then
    raise exception 'journal entry % needs at least two lines', coalesce(new.entry_id, old.entry_id);
  end if;
  return null;
end;
$$;
create constraint trigger journal_line_balance_check
  after insert or update or delete on journal_line
  deferrable initially deferred
  for each row execute function journal_entry_balanced();

-- Posted lines are immutable: correct with a reversal entry, never an edit.
create or replace function journal_line_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'journal lines are immutable; post a reversal entry instead';
end;
$$;
create trigger journal_line_no_change before update or delete on journal_line
  for each row execute function journal_line_immutable();

-- ------------------------------------------------------------------ collections
-- A receipt is money an employee says they received. It is a claim until it is
-- deposited, and a fact only once a bank transaction matches it.
create table payment_receipt (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  legal_entity_id   uuid not null references legal_entity(id) on delete restrict,
  lease_id          uuid references lease(id) on delete restrict,
  tenant_party_id   uuid references tenant_party(id) on delete restrict,
  receipt_no        text not null,
  method            text not null check (method in
                      ('cash','cheque','bank_transfer','card','online','offset','other')),
  amount            numeric(18,2) not null check (amount > 0),
  currency          char(3) not null default 'QAR',
  received_on       date not null,
  collected_by      uuid references app_user(id),       -- employee who took the money
  cheque_id         uuid references cheque(id) on delete set null,
  bank_account_id   uuid references bank_account(id),   -- destination for transfers
  deposit_id        uuid,                                -- fk added below
  -- Lifecycle. Each step needs its own evidence; nothing is inferred.
  status            text not null default 'collected' check (status in
                      ('collected','cash_in_hand','deposited','bank_matched',
                       'returned','disputed','void')),
  verified_by       uuid references app_user(id),
  verified_at       timestamptz,
  journal_entry_id  uuid references journal_entry(id),
  notes             text,
  created_by        uuid references app_user(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organisation_id, receipt_no)
);
create index payment_receipt_lease_idx  on payment_receipt (lease_id);
create index payment_receipt_status_idx on payment_receipt (organisation_id, status, received_on);
create index payment_receipt_collector_idx on payment_receipt (collected_by, status);
create trigger payment_receipt_touch before update on payment_receipt for each row execute function touch_updated_at();

-- Allocation of receipts against expected charges (supports partial payments and
-- one payment covering several charges).
create table payment_allocation (
  id              uuid primary key default gen_random_uuid(),
  receipt_id      uuid not null references payment_receipt(id) on delete cascade,
  rent_charge_id  uuid not null references rent_charge(id) on delete restrict,
  amount          numeric(18,2) not null check (amount > 0),
  allocated_by    uuid references app_user(id),
  allocated_at    timestamptz not null default now(),
  unique (receipt_id, rent_charge_id)
);
create index payment_allocation_charge_idx on payment_allocation (rent_charge_id);

-- Allocations may never exceed either side.
create or replace function payment_allocation_within_bounds() returns trigger language plpgsql as $$
declare
  alloc_total numeric(18,2);
  receipt_amt numeric(18,2);
  charge_amt  numeric(18,2);
begin
  select sum(amount) into alloc_total from payment_allocation where receipt_id = new.receipt_id;
  select amount into receipt_amt from payment_receipt where id = new.receipt_id;
  if alloc_total > receipt_amt then
    raise exception 'allocations (%) exceed receipt amount (%)', alloc_total, receipt_amt;
  end if;
  select sum(amount) into alloc_total from payment_allocation where rent_charge_id = new.rent_charge_id;
  select amount into charge_amt from rent_charge where id = new.rent_charge_id;
  if alloc_total > charge_amt then
    raise exception 'allocations (%) exceed charge amount (%)', alloc_total, charge_amt;
  end if;
  return new;
end;
$$;
create trigger payment_allocation_bounds after insert or update on payment_allocation
  for each row execute function payment_allocation_within_bounds();

-- ------------------------------------------------------------------ cash deposits
create table cash_deposit (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  legal_entity_id   uuid not null references legal_entity(id) on delete restrict,
  bank_account_id   uuid not null references bank_account(id) on delete restrict,
  deposit_ref       text,
  deposited_on      date not null,
  amount            numeric(18,2) not null check (amount > 0),
  deposited_by      uuid references app_user(id),
  slip_document_id  uuid references document(id),
  status            text not null default 'claimed' check (status in ('claimed','bank_matched','disputed')),
  journal_entry_id  uuid references journal_entry(id),
  created_at        timestamptz not null default now()
);
alter table payment_receipt add constraint payment_receipt_deposit_fk
  foreign key (deposit_id) references cash_deposit(id) on delete set null;

-- ------------------------------------------------------------------ bank feed
create table bank_import_batch (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  bank_account_id uuid not null references bank_account(id) on delete restrict,
  source          text not null check (source in ('csv','excel','mt940','api','open_banking','manual')),
  document_id     uuid references document(id),
  period_start    date,
  period_end      date,
  row_count       integer not null default 0,
  duplicate_count integer not null default 0,
  file_sha256     text,
  imported_by     uuid references app_user(id),
  imported_at     timestamptz not null default now(),
  notes           text
);

create table bank_transaction (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  bank_account_id   uuid not null references bank_account(id) on delete restrict,
  import_batch_id   uuid references bank_import_batch(id) on delete set null,
  external_id       text,                       -- bank's own reference, when provided
  value_date        date not null,
  booking_date      date,
  amount            numeric(18,2) not null,     -- signed: credit positive, debit negative
  currency          char(3) not null default 'QAR',
  balance_after     numeric(18,2),
  description       text not null,
  counterparty      text,
  reference         text,
  match_status      text not null default 'unmatched' check (match_status in
                      ('unmatched','suggested','matched','ignored','split')),
  journal_entry_id  uuid references journal_entry(id),
  row_sha256        text not null,              -- dedupe key for re-imported statements
  created_at        timestamptz not null default now(),
  unique (bank_account_id, row_sha256)
);
create index bank_transaction_account_date_idx on bank_transaction (bank_account_id, value_date);
create index bank_transaction_status_idx on bank_transaction (organisation_id, match_status, value_date);

-- A match is evidence linking bank money to internal records. Confidence and the
-- matching rule are recorded so every automatic match can be audited or undone.
create table bank_match (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references organisation(id) on delete restrict,
  bank_transaction_id uuid not null references bank_transaction(id) on delete cascade,
  target_kind         text not null check (target_kind in
                        ('payment_receipt','cash_deposit','cheque','expense','inter_entity','unidentified')),
  target_id           uuid,
  amount              numeric(18,2) not null check (amount > 0),
  confidence          numeric(4,3) not null default 1.000 check (confidence between 0 and 1),
  rule_code           text,                     -- which matcher produced it
  matched_by          uuid references app_user(id),
  matched_kind        text not null default 'manual' check (matched_kind in ('manual','auto','imported')),
  confirmed_by        uuid references app_user(id),
  confirmed_at        timestamptz,
  created_at          timestamptz not null default now()
);
create index bank_match_txn_idx on bank_match (bank_transaction_id);
create index bank_match_target_idx on bank_match (target_kind, target_id);

-- ------------------------------------------------------------------ expenses
create table expense (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  legal_entity_id   uuid not null references legal_entity(id) on delete restrict,
  property_id       uuid references property(id) on delete restrict,
  unit_id           uuid references unit(id) on delete set null,
  category          text not null check (category in (
                      'maintenance','utilities','cleaning','security','insurance','government_fees',
                      'management','salaries','marketing','finance_cost','capex','other')),
  vendor_name       text,
  description       text,
  invoice_no        text,
  expense_date      date not null,
  amount            numeric(18,2) not null check (amount > 0),
  currency          char(3) not null default 'QAR',
  payment_status    text not null default 'unpaid' check (payment_status in ('unpaid','partial','paid','disputed')),
  paid_on           date,
  bank_account_id   uuid references bank_account(id),
  document_id       uuid references document(id),
  journal_entry_id  uuid references journal_entry(id),
  approved_by       uuid references app_user(id),
  created_at        timestamptz not null default now()
);
create index expense_property_idx on expense (property_id, expense_date);
create index expense_entity_idx on expense (legal_entity_id, expense_date);

-- ------------------------------------------------------------------ reconciliation runs
create table reconciliation_run (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references organisation(id) on delete restrict,
  legal_entity_id     uuid references legal_entity(id) on delete restrict,  -- null = consolidated
  period_start        date not null,
  period_end          date not null,
  expected_total      numeric(18,2) not null,
  collected_total     numeric(18,2) not null,
  deposited_total     numeric(18,2) not null,
  bank_credit_total   numeric(18,2) not null,
  matched_total       numeric(18,2) not null,
  variance_total      numeric(18,2) not null,
  breakdown           jsonb not null default '{}'::jsonb,  -- classified difference
  run_by              uuid references app_user(id),
  run_at              timestamptz not null default now()
);
create index reconciliation_run_period_idx on reconciliation_run (organisation_id, period_start, period_end);

-- ------------------------------------------------------------------ derived views
-- Settlement of each expected charge, from allocations only.
create view v_rent_charge_status as
select
  rc.id                                   as rent_charge_id,
  rc.organisation_id,
  rc.lease_id,
  l.legal_entity_id,
  l.property_id,
  l.unit_id,
  l.tenant_party_id,
  rc.charge_type,
  rc.due_date,
  rc.amount,
  coalesce(sum(pa.amount) filter (where pr.status <> 'void' and pr.status <> 'returned'), 0) as settled_amount,
  rc.amount - coalesce(sum(pa.amount) filter (where pr.status <> 'void' and pr.status <> 'returned'), 0) as outstanding_amount,
  case
    when rc.is_void then 'void'
    when coalesce(sum(pa.amount) filter (where pr.status = 'returned'), 0) > 0
         and coalesce(sum(pa.amount) filter (where pr.status not in ('void','returned')), 0) = 0
      then 'returned_cheque'
    when coalesce(sum(pa.amount) filter (where pr.status not in ('void','returned')), 0) >= rc.amount
      then 'settled'
    when coalesce(sum(pa.amount) filter (where pr.status not in ('void','returned')), 0) > 0
      then case when rc.due_date < current_date then 'partially_overdue' else 'partially_settled' end
    when rc.due_date < current_date then 'overdue'
    else 'expected'
  end as settlement_status
from rent_charge rc
join lease l on l.id = rc.lease_id
left join payment_allocation pa on pa.rent_charge_id = rc.id
left join payment_receipt pr on pr.id = pa.receipt_id
group by rc.id, l.legal_entity_id, l.property_id, l.unit_id, l.tenant_party_id;

-- Where each collected amount actually stands, including bank evidence.
create view v_receipt_pipeline as
select
  pr.id as receipt_id,
  pr.organisation_id,
  pr.legal_entity_id,
  pr.lease_id,
  pr.method,
  pr.amount,
  pr.received_on,
  pr.collected_by,
  pr.status,
  coalesce(sum(bm.amount), 0) as bank_matched_amount,
  case
    when pr.status = 'void'      then 'void'
    when pr.status = 'returned'  then 'returned_cheque'
    when pr.status = 'disputed'  then 'disputed'
    when coalesce(sum(bm.amount), 0) >= pr.amount then 'bank_matched'
    when pr.deposit_id is not null or pr.status = 'deposited' then 'deposited_not_matched'
    when pr.method = 'cash'      then 'cash_in_hand'
    else 'collected_unreconciled'
  end as pipeline_status
from payment_receipt pr
left join bank_match bm
  on bm.target_kind = 'payment_receipt' and bm.target_id = pr.id
group by pr.id;
