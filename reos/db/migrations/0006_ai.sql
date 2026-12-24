-- 0006_ai.sql — AI agents, their runs, advisory output, market evidence and the
-- approval gate. Agents analyse and recommend; anything consequential waits for a
-- human decision recorded in `approval_request`.

create table ai_agent (
  code            text primary key,
  name_en         text not null,
  name_ar         text not null,
  purpose         text not null,
  -- Permission codes this agent may exercise. Never includes money movement.
  allowed_permissions text[] not null default '{}',
  requires_approval_for text[] not null default '{}',
  is_enabled      boolean not null default true
);

create table agent_run (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  agent_code      text not null references ai_agent(code) on delete restrict,
  trigger_kind    text not null check (trigger_kind in ('user','schedule','event','api')),
  triggered_by    uuid references app_user(id),
  input           jsonb not null default '{}'::jsonb,
  status          text not null default 'running' check (status in
                    ('running','succeeded','failed','needs_approval','cancelled')),
  output          jsonb,
  error           text,
  model           text,
  input_tokens    integer,
  output_tokens   integer,
  cost_usd        numeric(12,4),
  started_at      timestamptz not null default now(),
  finished_at     timestamptz
);
create index agent_run_agent_idx on agent_run (organisation_id, agent_code, started_at desc);

-- Every consequential action an agent (or a restricted user) proposes.
create table approval_request (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  requested_by_user uuid references app_user(id),
  requested_by_agent text references ai_agent(code),
  action          text not null,        -- 'listing.publish', 'message.send', 'expense.pay', ...
  subject_table   text,
  subject_id      uuid,
  payload         jsonb not null default '{}'::jsonb,
  risk_note       text,
  status          text not null default 'pending' check (status in
                    ('pending','approved','rejected','expired','executed','failed')),
  decided_by      uuid references app_user(id),
  decided_at      timestamptz,
  decision_note   text,
  executed_at     timestamptz,
  expires_at      timestamptz,
  created_at      timestamptz not null default now()
);
create index approval_request_pending_idx on approval_request (organisation_id, status, created_at desc);

-- Advisory output. Recommendations must carry their evidence, assumptions and
-- confidence, or they cannot be stored.
create table advisory_opinion (
  id                uuid primary key default gen_random_uuid(),
  organisation_id   uuid not null references organisation(id) on delete restrict,
  agent_run_id      uuid references agent_run(id) on delete set null,
  subject_table     text not null,
  subject_id        uuid not null,
  question          text not null,
  recommendation    text not null,
  rationale         text not null,
  assumptions       jsonb not null,
  risks             jsonb not null,
  data_sources      jsonb not null,     -- [{source, as_of, kind: internal|external|absent}]
  data_as_of        date,
  confidence        text not null check (confidence in ('low','medium','high')),
  data_gaps         text,               -- stated plainly when market data is unavailable
  created_at        timestamptz not null default now(),
  constraint advisory_requires_evidence check (jsonb_array_length(data_sources) >= 1)
);
create index advisory_subject_idx on advisory_opinion (subject_table, subject_id, created_at desc);

-- Market evidence actually seen, with provenance. Nothing in the platform may quote
-- a market price that is not a row here.
create table market_comparable (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid references organisation(id) on delete cascade,  -- null = shared reference data
  source_kind     text not null check (source_kind in
                    ('internal_lease','owner_provided','portal_feed','official_statistics','broker_quote')),
  source_name     text not null,
  source_url      text,
  collected_at    timestamptz not null default now(),
  district        text,
  city            text not null default 'Doha',
  property_type   text,
  bedrooms        integer,
  area_sqm        numeric(12,2),
  rent_amount     numeric(18,2),
  rent_period     text check (rent_period in ('month','year')),
  sale_price      numeric(18,2),
  observed_on     date not null,
  notes           text
);
create index market_comparable_lookup_idx on market_comparable (city, district, property_type, bedrooms, observed_on desc);

-- Conversations handled by the tenant communication centre.
create table conversation (
  id              uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisation(id) on delete restrict,
  channel         text not null check (channel in ('web_chat','whatsapp','email','sms','phone')),
  external_ref    text,
  contact_name    text,
  contact_handle  text,
  language        text not null default 'en' check (language in ('en','ar')),
  enquiry_id      uuid references enquiry(id) on delete set null,
  lease_id        uuid references lease(id) on delete set null,
  topic           text check (topic in ('availability','pricing','maintenance','payment','contract','viewing','other')),
  routed_role     text references role(code),
  assigned_to     uuid references app_user(id),
  status          text not null default 'open' check (status in ('open','awaiting_human','closed')),
  escalated_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index conversation_status_idx on conversation (organisation_id, status, updated_at desc);
create trigger conversation_touch before update on conversation for each row execute function touch_updated_at();

create table message (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversation(id) on delete cascade,
  -- Sender is always disclosed. An AI reply is labelled 'ai_agent' and is shown as
  -- such to the contact; it is never presented as an employee.
  sender_kind     text not null check (sender_kind in ('contact','ai_agent','employee','system')),
  sender_user_id  uuid references app_user(id),
  sender_agent    text references ai_agent(code),
  body            text not null,
  language        text check (language in ('en','ar')),
  sent_at         timestamptz not null default now(),
  delivery_status text not null default 'sent' check (delivery_status in ('queued','sent','delivered','read','failed'))
);
create index message_conversation_idx on message (conversation_id, sent_at);
