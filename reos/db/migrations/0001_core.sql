-- 0001_core.sql — organisations, identity, RBAC, legal entities, property hierarchy,
-- document archive and the immutable audit log.
-- Money is numeric(18,2); QAR is the default currency. All timestamps are timestamptz (UTC).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- organisations
create table organisation (
  id              uuid primary key default gen_random_uuid(),
  name            text        not null,
  name_ar         text,
  country_code    char(2)     not null default 'QA',
  base_currency   char(3)     not null default 'QAR',
  timezone        text        not null default 'Asia/Qatar',
  created_at      timestamptz not null default now(),
  is_active       boolean     not null default true
);

-- ---------------------------------------------------------------- identity
create table app_user (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid        not null references organisation(id) on delete restrict,
  email           text        not null,
  full_name       text        not null,
  full_name_ar    text,
  phone           text,
  password_hash   text        not null,       -- scrypt: scrypt$N$r$p$salt$hash
  mfa_secret      text,                       -- TOTP secret (null = not enrolled)
  mfa_enforced    boolean     not null default false,
  locale          text        not null default 'en' check (locale in ('en','ar')),
  is_active       boolean     not null default true,
  last_login_at   timestamptz,
  failed_logins   integer     not null default 0,
  locked_until    timestamptz,
  created_at      timestamptz not null default now()
);
create unique index app_user_email_key on app_user (lower(email));
create index app_user_org_idx on app_user (organisation_id);

create table user_session (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid        not null references app_user(id) on delete cascade,
  token_hash      text        not null unique,   -- sha256 of the opaque cookie value
  issued_at       timestamptz not null default now(),
  expires_at      timestamptz not null,
  revoked_at      timestamptz,
  ip              inet,
  user_agent      text,
  mfa_satisfied   boolean     not null default false
);
create index user_session_user_idx on user_session (user_id, expires_at desc);

-- ---------------------------------------------------------------- RBAC
-- Roles are fixed (code) but permissions are data, so new capabilities do not
-- require a schema change. A role grant is always scoped: organisation-wide, or
-- restricted to one legal entity.
create table role (
  code            text primary key,
  name_en         text not null,
  name_ar         text not null,
  description     text
);

create table permission (
  code            text primary key,   -- e.g. 'finance.payment.record'
  description     text not null,
  is_sensitive    boolean not null default false
);

create table role_permission (
  role_code       text not null references role(code) on delete cascade,
  permission_code text not null references permission(code) on delete cascade,
  primary key (role_code, permission_code)
);

create table legal_entity (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  code            text not null,
  name_en         text not null,
  name_ar         text,
  entity_type     text not null check (entity_type in ('individual','company','establishment','trust')),
  registration_no text,
  tax_id          text,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  unique (organisation_id, code)
);

create table user_role_grant (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references app_user(id) on delete cascade,
  role_code       text not null references role(code) on delete restrict,
  legal_entity_id uuid references legal_entity(id) on delete cascade,  -- null = all entities in org
  granted_by      uuid references app_user(id),
  granted_at      timestamptz not null default now(),
  revoked_at      timestamptz
);
create unique index user_role_grant_unique
  on user_role_grant (user_id, role_code, coalesce(legal_entity_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where revoked_at is null;

-- ---------------------------------------------------------------- property hierarchy
-- Owner → Legal Entity → Property → Building → Unit → Lease → Tenant
create table property (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  legal_entity_id   uuid not null references legal_entity(id) on delete restrict,
  reference         text not null,                    -- human-facing property ID
  name_en           text not null,
  name_ar           text,
  category          text not null check (category in (
                      'commercial_complex','residential_building','apartment','retail_shop',
                      'villa','office','land','short_term_rental','warehouse','other')),
  address_line      text,
  address_line_ar   text,
  district          text,
  city              text not null default 'Doha',
  country_code      char(2) not null default 'QA',
  latitude          numeric(9,6),
  longitude         numeric(9,6),
  plot_number       text,
  title_deed_no     text,
  built_area_sqm    numeric(12,2),
  land_area_sqm     numeric(12,2),
  year_built        integer,
  acquisition_date  date,
  acquisition_cost  numeric(18,2),
  status            text not null default 'active'
                      check (status in ('active','under_development','disposed','on_hold')),
  notes             text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organisation_id, reference)
);
create index property_entity_idx on property (legal_entity_id);
create index property_category_idx on property (organisation_id, category);
create index property_geo_idx on property (latitude, longitude);

create table building (
  id              uuid primary key default gen_random_uuid(),
  property_id     uuid not null references property(id) on delete cascade,
  name_en         text not null,
  name_ar         text,
  floors          integer,
  notes           text,
  created_at      timestamptz not null default now()
);
create index building_property_idx on building (property_id);

create table unit (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  property_id       uuid not null references property(id) on delete cascade,
  building_id       uuid references building(id) on delete set null,
  code              text not null,                   -- unit number as used on site
  unit_type         text not null check (unit_type in (
                      'apartment','shop','office','villa','warehouse','studio','land_plot','other')),
  floor             integer,
  bedrooms          integer,
  bathrooms         integer,
  area_sqm          numeric(12,2),
  market_rent       numeric(18,2),                   -- asking rent per month
  status            text not null default 'vacant'
                      check (status in ('vacant','occupied','reserved','under_maintenance','not_rentable')),
  furnishing        text check (furnishing in ('unfurnished','semi_furnished','furnished')),
  amenities         jsonb not null default '[]'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (property_id, code)
);
create index unit_property_idx on unit (property_id);
create index unit_status_idx on unit (organisation_id, status);

-- ---------------------------------------------------------------- counterparties
create table tenant_party (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  party_type        text not null check (party_type in ('individual','company')),
  name_en           text not null,
  name_ar           text,
  email             text,
  phone             text,
  national_id       text,                 -- QID / CR number, stored for contract matching
  nationality       text,
  notes             text,
  created_at        timestamptz not null default now()
);
create index tenant_party_org_idx on tenant_party (organisation_id);
create index tenant_party_name_idx on tenant_party (organisation_id, lower(name_en));

-- ---------------------------------------------------------------- document archive
-- Originals are immutable: a new version is a new row. Nothing is overwritten.
create table document (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  doc_type          text not null check (doc_type in (
                      'lease','title_deed','id_document','cheque_image','bank_statement',
                      'invoice','receipt','maintenance_photo','contract_amendment','other')),
  subject_table     text not null,        -- 'property' | 'unit' | 'lease' | ...
  subject_id        uuid not null,
  version           integer not null default 1,
  storage_key       text not null,        -- object storage key; never a public URL
  file_name         text not null,
  mime_type         text not null,
  byte_size         bigint not null,
  sha256            text not null,
  uploaded_by       uuid references app_user(id),
  uploaded_at       timestamptz not null default now(),
  supersedes_id     uuid references document(id),
  extraction_status text not null default 'pending'
                      check (extraction_status in ('pending','processing','extracted','failed','not_applicable')),
  extraction        jsonb,                -- AI-extracted fields + confidence, never auto-applied
  unique (subject_table, subject_id, doc_type, version)
);
create index document_subject_idx on document (subject_table, subject_id);

-- ---------------------------------------------------------------- audit log
-- Append-only. Corrections are new rows; updates and deletes are blocked by trigger.
create table audit_log (
  id              bigserial primary key,
  organisation_id uuid references organisation(id),
  actor_user_id   uuid references app_user(id),
  actor_kind      text not null default 'user' check (actor_kind in ('user','agent','system')),
  actor_label     text,                 -- agent name when actor_kind = 'agent'
  action          text not null,        -- 'lease.create', 'payment.record', ...
  subject_table   text,
  subject_id      uuid,
  before_state    jsonb,
  after_state     jsonb,
  ip              inet,
  request_id      text,
  occurred_at     timestamptz not null default now()
);
create index audit_log_subject_idx on audit_log (subject_table, subject_id, occurred_at desc);
create index audit_log_actor_idx on audit_log (actor_user_id, occurred_at desc);

create or replace function audit_log_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only (attempted %)', tg_op;
end;
$$;
create trigger audit_log_no_update before update or delete on audit_log
  for each statement execute function audit_log_is_append_only();

-- updated_at maintenance
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger property_touch before update on property for each row execute function touch_updated_at();
create trigger unit_touch     before update on unit     for each row execute function touch_updated_at();
