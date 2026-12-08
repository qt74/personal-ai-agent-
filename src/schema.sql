-- Personal AI OS schema (PostgreSQL / Supabase / PGlite)

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS owner (
  id INT PRIMARY KEY DEFAULT 1,
  pass_hash TEXT NOT NULL,
  totp_secret_enc TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  device_name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  last_seen TIMESTAMPTZ DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked BOOLEAN DEFAULT false
);

CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_ar TEXT,
  title TEXT NOT NULL,
  department TEXT NOT NULL,
  station TEXT NOT NULL,
  color TEXT NOT NULL,
  responsibilities TEXT NOT NULL,
  style TEXT NOT NULL,
  tools JSONB NOT NULL DEFAULT '[]',
  default_tier TEXT NOT NULL DEFAULT 'light',
  permission_level TEXT NOT NULL DEFAULT 'suggest', -- suggest | act_with_approval | act
  enabled BOOLEAN NOT NULL DEFAULT true,
  paused BOOLEAN NOT NULL DEFAULT false,
  state TEXT NOT NULL DEFAULT 'idle',
  activity TEXT,
  current_task_id BIGINT,
  custom BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS tasks (
  id BIGSERIAL PRIMARY KEY,
  employee_id TEXT REFERENCES employees(id),
  parent_id BIGINT,
  title TEXT NOT NULL,
  input TEXT NOT NULL,
  priority INT NOT NULL DEFAULT 3,          -- 1 highest .. 5 lowest
  status TEXT NOT NULL DEFAULT 'queued',    -- queued|working|scheduled|waiting_approval|completed|error|cancelled|paused
  progress INT NOT NULL DEFAULT 0,
  essential BOOLEAN NOT NULL DEFAULT true,
  requires_local BOOLEAN NOT NULL DEFAULT false,
  idempotency_key TEXT UNIQUE,
  run_after TIMESTAMPTZ DEFAULT now(),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3,
  locked_by TEXT,
  locked_at TIMESTAMPTZ,
  result TEXT,
  error TEXT,
  sources JSONB NOT NULL DEFAULT '[]',
  tier TEXT,
  model TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS tasks_status_idx ON tasks(status, run_after);
CREATE INDEX IF NOT EXISTS tasks_emp_idx ON tasks(employee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY,
  type TEXT NOT NULL,
  employee_id TEXT,
  task_id BIGINT,
  data JSONB NOT NULL DEFAULT '{}',
  at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_emp_idx ON events(employee_id, at DESC);

CREATE TABLE IF NOT EXISTS usage (
  id BIGSERIAL PRIMARY KEY,
  task_id BIGINT,
  employee_id TEXT,
  model TEXT NOT NULL,
  input_tokens INT NOT NULL,
  output_tokens INT NOT NULL,
  cache_read_tokens INT NOT NULL DEFAULT 0,
  cache_write_tokens INT NOT NULL DEFAULT 0,
  web_searches INT NOT NULL DEFAULT 0,
  cost_usd NUMERIC(12,6),            -- NULL when no price is configured for the model
  latency_ms INT,
  at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS usage_at_idx ON usage(at);

CREATE TABLE IF NOT EXISTS approvals (
  id BIGSERIAL PRIMARY KEY,
  task_id BIGINT,
  employee_id TEXT,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending|approved|rejected|executed|failed
  result TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS memories (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'fact',        -- fact|preference|routine|decision
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed',  -- proposed|confirmed
  tags TEXT[] NOT NULL DEFAULT '{}',
  source TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cache (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  expires_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS integrations (
  provider TEXT PRIMARY KEY,                -- google | microsoft
  account TEXT,
  tokens_enc TEXT,
  scopes TEXT,
  sync_state JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'disconnected',
  last_error TEXT,
  last_sync TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS emails (
  id TEXT PRIMARY KEY,                      -- provider:messageId
  provider TEXT NOT NULL,
  thread_id TEXT,
  from_addr TEXT,
  subject TEXT,
  snippet TEXT,
  received_at TIMESTAMPTZ,
  category TEXT,                            -- important|normal|newsletter|promo|spam|suspicious|review
  rule TEXT,
  summary TEXT,
  actions JSONB,
  content_hash TEXT,
  needs_reply BOOLEAN DEFAULT false,
  replied BOOLEAN DEFAULT false
);
CREATE INDEX IF NOT EXISTS emails_recv_idx ON emails(received_at DESC);

CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT PRIMARY KEY,                      -- provider:eventId
  provider TEXT NOT NULL,
  title TEXT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  location TEXT,
  all_day BOOLEAN DEFAULT false
);
CREATE INDEX IF NOT EXISTS cal_start_idx ON calendar_events(starts_at);

CREATE TABLE IF NOT EXISTS courses (
  id BIGSERIAL PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  schedule JSONB NOT NULL DEFAULT '[]'      -- [{day:0-6,start:"10:00",end:"11:15",room:""}]
);

CREATE TABLE IF NOT EXISTS academic_items (
  id BIGSERIAL PRIMARY KEY,
  course_id BIGINT REFERENCES courses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                       -- assignment|exam|project|quiz|reading
  title TEXT NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  est_hours NUMERIC(5,1) DEFAULT 2,
  status TEXT NOT NULL DEFAULT 'open',      -- open|done
  notes TEXT
);

CREATE TABLE IF NOT EXISTS business_projects (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT,
  description TEXT,
  goals JSONB NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS business_metrics (
  id BIGSERIAL PRIMARY KEY,
  project_id BIGINT REFERENCES business_projects(id) ON DELETE CASCADE,
  metric TEXT NOT NULL,                     -- orders|revenue_qar|ad_spend_qar|...
  value NUMERIC(14,2) NOT NULL,
  period_date DATE NOT NULL,
  kind TEXT NOT NULL DEFAULT 'actual',      -- actual|estimate
  source TEXT
);

CREATE TABLE IF NOT EXISTS todos (
  id BIGSERIAL PRIMARY KEY,
  area TEXT NOT NULL DEFAULT 'personal',    -- personal|academic|business
  project_id BIGINT,
  title TEXT NOT NULL,
  due_at TIMESTAMPTZ,
  est_minutes INT DEFAULT 30,
  priority INT DEFAULT 3,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  sub JSONB NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT,
  level TEXT DEFAULT 'info',
  read BOOLEAN DEFAULT false,
  dedupe_key TEXT UNIQUE,
  at TIMESTAMPTZ DEFAULT now()
);
