-- 0002_leasing.sql — leases, rent charge schedules, cheque register, alerts.

create table lease (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references organisation(id) on delete restrict,
  legal_entity_id     uuid not null references legal_entity(id) on delete restrict,
  property_id         uuid not null references property(id) on delete restrict,
  unit_id             uuid references unit(id) on delete restrict,   -- null = whole property let
  tenant_party_id     uuid not null references tenant_party(id) on delete restrict,
  lease_no            text not null,
  lease_kind          text not null default 'long_term'
                        check (lease_kind in ('long_term','short_term')),
  start_date          date not null,
  end_date            date not null,
  rent_amount         numeric(18,2) not null check (rent_amount >= 0),  -- per payment period
  payment_frequency   text not null check (payment_frequency in
                        ('monthly','quarterly','semi_annual','annual','one_off')),
  payment_day         integer check (payment_day between 1 and 28),
  annual_rent         numeric(18,2) generated always as (
                        rent_amount * case payment_frequency
                          when 'monthly' then 12 when 'quarterly' then 4
                          when 'semi_annual' then 2 when 'annual' then 1 else 1 end
                      ) stored,
  security_deposit    numeric(18,2) not null default 0 check (security_deposit >= 0),
  grace_period_days   integer not null default 0 check (grace_period_days >= 0),
  escalation_percent  numeric(6,3) not null default 0,
  auto_renew          boolean not null default false,
  renewal_notice_days integer not null default 60,
  status              text not null default 'draft' check (status in
                        ('draft','active','expired','terminated','renewed')),
  terminated_on       date,
  termination_reason  text,
  renewed_from_id     uuid references lease(id),
  source_document_id  uuid references document(id),
  currency            char(3) not null default 'QAR',
  notes               text,
  created_by          uuid references app_user(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (organisation_id, lease_no),
  constraint lease_dates_ordered check (end_date > start_date)
);
create index lease_unit_idx     on lease (unit_id);
create index lease_property_idx on lease (property_id);
create index lease_tenant_idx   on lease (tenant_party_id);
create index lease_expiry_idx   on lease (organisation_id, end_date) where status = 'active';
create trigger lease_touch before update on lease for each row execute function touch_updated_at();

-- Only one active lease per unit at a time (overlap is a data error, not a business case).
create unique index lease_active_unit_unique on lease (unit_id) where status = 'active' and unit_id is not null;

-- --------------------------------------------------------- expected money (charges)
-- One row per amount the tenant is contractually expected to pay. Generated from the
-- lease, never from a payment. Settlement is derived from allocations (0003).
create table rent_charge (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  lease_id          uuid not null references lease(id) on delete cascade,
  charge_type       text not null default 'rent' check (charge_type in
                      ('rent','security_deposit','service_charge','utility','penalty','other')),
  period_start      date,
  period_end        date,
  due_date          date not null,
  amount            numeric(18,2) not null check (amount > 0),
  currency          char(3) not null default 'QAR',
  cheque_id         uuid,                        -- fk added in 0002 after cheque table
  is_void           boolean not null default false,
  void_reason       text,
  created_at        timestamptz not null default now(),
  unique (lease_id, charge_type, due_date, period_start)
);
create index rent_charge_due_idx   on rent_charge (organisation_id, due_date) where is_void = false;
create index rent_charge_lease_idx on rent_charge (lease_id);

-- --------------------------------------------------------- cheque register
create table cheque (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  lease_id          uuid references lease(id) on delete set null,
  tenant_party_id   uuid references tenant_party(id) on delete set null,
  cheque_number     text not null,
  drawer_name       text,
  drawer_bank       text,
  account_last4     text,
  cheque_date       date not null,
  amount            numeric(18,2) not null check (amount > 0),
  currency          char(3) not null default 'QAR',
  status            text not null default 'in_custody' check (status in
                      ('in_custody','deposited','cleared','returned','replaced','cancelled')),
  custody_user_id   uuid references app_user(id),
  deposited_on      date,
  cleared_on        date,
  returned_on       date,
  return_reason     text,
  replaced_by_id    uuid references cheque(id),
  bank_account_id   uuid,                     -- fk added in 0003
  image_document_id uuid references document(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organisation_id, cheque_number, drawer_bank)
);
create index cheque_lease_idx  on cheque (lease_id);
create index cheque_status_idx on cheque (organisation_id, status, cheque_date);
create trigger cheque_touch before update on cheque for each row execute function touch_updated_at();

alter table rent_charge
  add constraint rent_charge_cheque_fk foreign key (cheque_id) references cheque(id) on delete set null;

-- --------------------------------------------------------- alerts
create table alert (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete cascade,
  legal_entity_id uuid references legal_entity(id) on delete cascade,
  alert_type      text not null check (alert_type in (
                    'lease_expiring','lease_renewal_due','payment_overdue','cheque_returned',
                    'document_missing','contract_changed','reconciliation_gap','maintenance_sla',
                    'cash_undeposited','bank_unmatched')),
  severity        text not null default 'info' check (severity in ('info','warning','critical')),
  subject_table   text,
  subject_id      uuid,
  title_en        text not null,
  title_ar        text,
  detail          jsonb not null default '{}'::jsonb,
  due_date        date,
  status          text not null default 'open' check (status in ('open','acknowledged','resolved','dismissed')),
  acknowledged_by uuid references app_user(id),
  resolved_at     timestamptz,
  created_at      timestamptz not null default now(),
  unique (organisation_id, alert_type, subject_table, subject_id, due_date)
);
create index alert_open_idx on alert (organisation_id, status, severity, created_at desc);
