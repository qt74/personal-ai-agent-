-- 0005_marketplace.sql — public rental marketplace, enquiries, viewings, applications.
-- A listing is a publication of a unit. Availability always comes from the unit and
-- its leases/bookings, so the public site can never advertise an occupied unit.

create table listing (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  unit_id           uuid not null references unit(id) on delete cascade,
  slug              text not null,
  title_en          text not null,
  title_ar          text,
  description_en    text,
  description_ar    text,
  asking_rent       numeric(18,2) not null check (asking_rent > 0),
  rent_period       text not null default 'month' check (rent_period in ('day','week','month','year')),
  min_lease_months  integer,
  available_from    date,
  is_published      boolean not null default false,
  published_at      timestamptz,
  featured          boolean not null default false,
  seo_title         text,
  seo_description   text,
  view_count        integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organisation_id, slug)
);
create index listing_published_idx on listing (is_published, available_from);
create trigger listing_touch before update on listing for each row execute function touch_updated_at();

create table listing_media (
  id            uuid primary key default gen_random_uuid(),
  listing_id    uuid not null references listing(id) on delete cascade,
  document_id   uuid references document(id) on delete set null,
  public_url    text,
  alt_en        text,
  alt_ar        text,
  sort_order    integer not null default 0,
  is_cover      boolean not null default false
);
create index listing_media_listing_idx on listing_media (listing_id, sort_order);

create table enquiry (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  listing_id      uuid references listing(id) on delete set null,
  unit_id         uuid references unit(id) on delete set null,
  name            text not null,
  email           text,
  phone           text,
  preferred_lang  text not null default 'en' check (preferred_lang in ('en','ar')),
  message         text,
  channel         text not null default 'web' check (channel in ('web','whatsapp','email','phone','chat')),
  source          text,
  status          text not null default 'new' check (status in
                    ('new','contacted','viewing_booked','application','won','lost','spam')),
  assigned_to     uuid references app_user(id),
  routed_to_role  text references role(code),
  ai_handled      boolean not null default false,   -- true when an AI agent answered first
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index enquiry_status_idx on enquiry (organisation_id, status, created_at desc);
create trigger enquiry_touch before update on enquiry for each row execute function touch_updated_at();

create table viewing (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  enquiry_id      uuid references enquiry(id) on delete set null,
  unit_id         uuid not null references unit(id) on delete cascade,
  scheduled_for   timestamptz not null,
  agent_user_id   uuid references app_user(id),
  status          text not null default 'scheduled' check (status in
                    ('scheduled','confirmed','completed','no_show','cancelled')),
  feedback        text,
  created_at      timestamptz not null default now()
);
create index viewing_schedule_idx on viewing (organisation_id, scheduled_for);

create table tenant_application (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  unit_id           uuid not null references unit(id) on delete restrict,
  enquiry_id        uuid references enquiry(id) on delete set null,
  applicant_name    text not null,
  applicant_email   text,
  applicant_phone   text,
  employer          text,
  monthly_income    numeric(18,2),
  occupants         integer,
  desired_start     date,
  desired_months    integer,
  status            text not null default 'submitted' check (status in
                      ('submitted','screening','approved','rejected','withdrawn','converted')),
  decision_notes    text,
  decided_by        uuid references app_user(id),
  lease_id          uuid references lease(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create trigger tenant_application_touch before update on tenant_application
  for each row execute function touch_updated_at();

-- Short-term availability (nightly). Long leases block availability through `lease`.
create table booking (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  unit_id         uuid not null references unit(id) on delete cascade,
  channel         text not null default 'direct' check (channel in
                    ('direct','airbnb','booking_com','other_ota','channel_manager')),
  external_ref    text,
  guest_name      text,
  guest_contact   text,
  check_in        date not null,
  check_out       date not null,
  nightly_rate    numeric(18,2),
  total_amount    numeric(18,2),
  status          text not null default 'confirmed' check (status in
                    ('pending','confirmed','cancelled','checked_in','checked_out','no_show')),
  created_at      timestamptz not null default now(),
  constraint booking_dates check (check_out > check_in)
);
-- No double bookings: one confirmed stay per unit per night.
create extension if not exists btree_gist;
alter table booking add column stay daterange
  generated always as (daterange(check_in, check_out, '[)')) stored;
alter table booking add constraint booking_no_overlap
  exclude using gist (unit_id with =, stay with &&)
  where (status in ('pending','confirmed','checked_in'));

-- Outbound channel sync state. Nothing here connects to a platform by itself; each
-- row records what an authorised integration last pushed or pulled.
create table channel_connection (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  channel         text not null check (channel in ('airbnb','booking_com','channel_manager','property_portal')),
  display_name    text not null,
  status          text not null default 'not_configured' check (status in
                    ('not_configured','awaiting_credentials','awaiting_agreement','connected','error','disabled')),
  credential_ref  text,      -- secret manager reference, never the secret itself
  last_sync_at    timestamptz,
  last_error      text,
  created_at      timestamptz not null default now(),
  unique (organisation_id, channel, display_name)
);
