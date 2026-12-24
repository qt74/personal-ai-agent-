-- 0004_operations.sql — maintenance, vendors, work orders, service requests.

create table vendor (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  name            text not null,
  trade           text,
  phone           text,
  email           text,
  cr_number       text,
  rating          numeric(2,1) check (rating between 0 and 5),
  is_active       boolean not null default true,
  created_at      timestamptz not null default now()
);

create table maintenance_request (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  property_id       uuid not null references property(id) on delete restrict,
  unit_id           uuid references unit(id) on delete set null,
  lease_id          uuid references lease(id) on delete set null,
  reported_by_user  uuid references app_user(id),
  reported_by_party uuid references tenant_party(id),
  channel           text not null default 'portal' check (channel in ('portal','phone','whatsapp','email','chat','walk_in')),
  category          text not null check (category in
                      ('plumbing','electrical','ac_hvac','appliance','structural','pest',
                       'cleaning','elevator','security','other')),
  priority          text not null default 'normal' check (priority in ('low','normal','high','emergency')),
  title             text not null,
  description       text,
  status            text not null default 'new' check (status in
                      ('new','triaged','assigned','in_progress','on_hold','completed','verified','cancelled')),
  sla_due_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  closed_at         timestamptz
);
create index maintenance_request_property_idx on maintenance_request (property_id, status);
create index maintenance_request_open_idx on maintenance_request (organisation_id, status, priority);
create trigger maintenance_request_touch before update on maintenance_request
  for each row execute function touch_updated_at();

create table work_order (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  request_id        uuid not null references maintenance_request(id) on delete cascade,
  assigned_user_id  uuid references app_user(id),
  vendor_id         uuid references vendor(id),
  scheduled_for     timestamptz,
  started_at        timestamptz,
  completed_at      timestamptz,
  labour_cost       numeric(18,2) not null default 0,
  parts_cost        numeric(18,2) not null default 0,
  total_cost        numeric(18,2) generated always as (labour_cost + parts_cost) stored,
  expense_id        uuid references expense(id) on delete set null,
  completion_notes  text,
  tenant_confirmed  boolean not null default false,
  created_at        timestamptz not null default now()
);
create index work_order_request_idx on work_order (request_id);

create table request_attachment (
  id            uuid primary key default gen_random_uuid(),
  request_id    uuid not null references maintenance_request(id) on delete cascade,
  document_id   uuid not null references document(id) on delete cascade,
  created_at    timestamptz not null default now()
);
