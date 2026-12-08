-- Personal AI OS schema. Single-tenant, append-mostly, runs on SQLite locally
-- and on Postgres-compatible hosting via the same access layer.
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Per-employee settings the CEO controls at runtime.
CREATE TABLE IF NOT EXISTS employee_settings (
  employee_id        TEXT PRIMARY KEY,
  enabled            INTEGER NOT NULL DEFAULT 1,
  paused             INTEGER NOT NULL DEFAULT 0,
  permission_level   TEXT NOT NULL DEFAULT 'act_with_approval',
  max_tokens_task    INTEGER NOT NULL DEFAULT 4000,
  daily_cost_cap_usd REAL NOT NULL DEFAULT 0.2,
  granted_json       TEXT NOT NULL DEFAULT '[]',
  updated_at         TEXT NOT NULL
);

-- Live state that drives the office animation. Never written speculatively.
CREATE TABLE IF NOT EXISTS employee_runtime (
  employee_id     TEXT PRIMARY KEY,
  state           TEXT NOT NULL DEFAULT 'idle',
  current_task_id TEXT,
  progress        INTEGER,
  status_en       TEXT NOT NULL DEFAULT 'Idle',
  status_ar       TEXT NOT NULL DEFAULT 'متفرّغ',
  active_tool     TEXT,
  pos_x           REAL NOT NULL DEFAULT 0,
  pos_y           REAL NOT NULL DEFAULT 0,
  tasks_completed INTEGER NOT NULL DEFAULT 0,
  tasks_failed    INTEGER NOT NULL DEFAULT 0,
  tokens_in       INTEGER NOT NULL DEFAULT 0,
  tokens_out      INTEGER NOT NULL DEFAULT 0,
  cost_usd        REAL NOT NULL DEFAULT 0,
  last_active_at  TEXT,
  last_error      TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id               TEXT PRIMARY KEY,
  title            TEXT NOT NULL,
  brief            TEXT NOT NULL DEFAULT '',
  employee_id      TEXT NOT NULL,
  department       TEXT NOT NULL,
  status           TEXT NOT NULL,
  priority         INTEGER NOT NULL DEFAULT 3,
  progress         INTEGER NOT NULL DEFAULT 0,
  input_json       TEXT NOT NULL DEFAULT '{}',
  output           TEXT,
  sources_json     TEXT NOT NULL DEFAULT '[]',
  steps_json       TEXT NOT NULL DEFAULT '[]',
  tokens_in        INTEGER NOT NULL DEFAULT 0,
  tokens_out       INTEGER NOT NULL DEFAULT 0,
  cached_in        INTEGER NOT NULL DEFAULT 0,
  cost_usd         REAL NOT NULL DEFAULT 0,
  execution_path   TEXT,
  error            TEXT,
  approval_id      TEXT,
  qa_verdict       TEXT,
  qa_notes         TEXT,
  origin           TEXT NOT NULL DEFAULT 'ceo',
  requires_desktop INTEGER NOT NULL DEFAULT 0,
  run_after        TEXT,
  created_at       TEXT NOT NULL,
  started_at       TEXT,
  finished_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_queue ON tasks(status, priority, created_at);
CREATE INDEX IF NOT EXISTS idx_tasks_employee ON tasks(employee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS activity (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  employee_id TEXT,
  task_id     TEXT,
  text_en     TEXT NOT NULL,
  text_ar     TEXT NOT NULL,
  path        TEXT NOT NULL DEFAULT 'system',
  cost_usd    REAL NOT NULL DEFAULT 0,
  at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_at ON activity(at DESC);

CREATE TABLE IF NOT EXISTS chat (
  id          TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  role        TEXT NOT NULL,
  text        TEXT NOT NULL,
  path        TEXT,
  tokens_in   INTEGER NOT NULL DEFAULT 0,
  tokens_out  INTEGER NOT NULL DEFAULT 0,
  cost_usd    REAL NOT NULL DEFAULT 0,
  at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_employee ON chat(employee_id, at);

CREATE TABLE IF NOT EXISTS memories (
  id             TEXT PRIMARY KEY,
  kind           TEXT NOT NULL,
  text           TEXT NOT NULL,
  scope          TEXT NOT NULL DEFAULT '*',
  status         TEXT NOT NULL DEFAULT 'proposed',
  evidence       INTEGER NOT NULL DEFAULT 1,
  confidence     REAL NOT NULL DEFAULT 0.5,
  source_task_id TEXT,
  expires_at     TEXT,
  created_at     TEXT NOT NULL,
  confirmed_at   TEXT,
  UNIQUE(kind, text, scope)
);

CREATE TABLE IF NOT EXISTS approvals (
  id                  TEXT PRIMARY KEY,
  employee_id         TEXT NOT NULL,
  task_id             TEXT,
  action              TEXT NOT NULL,
  summary_en          TEXT NOT NULL,
  summary_ar          TEXT NOT NULL,
  details_json        TEXT NOT NULL DEFAULT '{}',
  risk                TEXT NOT NULL DEFAULT 'medium',
  status              TEXT NOT NULL DEFAULT 'pending',
  offer_standing_rule INTEGER NOT NULL DEFAULT 0,
  est_cost_usd        REAL NOT NULL DEFAULT 0,
  expires_at          TEXT,
  created_at          TEXT NOT NULL,
  resolved_at         TEXT
);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals(status, created_at DESC);

-- Every cost is a measured ledger row: model tokens, external credits, infra.
CREATE TABLE IF NOT EXISTS cost_entries (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL DEFAULT 'model',
  task_id     TEXT,
  employee_id TEXT,
  source      TEXT NOT NULL,
  tokens_in   INTEGER NOT NULL DEFAULT 0,
  tokens_out  INTEGER NOT NULL DEFAULT 0,
  cached_in   INTEGER NOT NULL DEFAULT 0,
  cost_usd    REAL NOT NULL DEFAULT 0,
  at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cost_at ON cost_entries(at DESC);
CREATE INDEX IF NOT EXISTS idx_cost_employee ON cost_entries(employee_id, at DESC);

-- Counts of real operations. Used for measured facts, never for invented savings.
CREATE TABLE IF NOT EXISTS counters (
  name  TEXT PRIMARY KEY,
  value REAL NOT NULL DEFAULT 0
);

-- Response cache keyed by content hash, so identical work is never repaid for.
CREATE TABLE IF NOT EXISTS result_cache (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  tier       TEXT NOT NULL,
  tokens_in  INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  hits       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS connectors (
  id            TEXT PRIMARY KEY,
  status        TEXT NOT NULL DEFAULT 'not_configured',
  -- AES-256-GCM ciphertext. Plaintext credentials are never stored or logged.
  secret_cipher TEXT,
  calls         INTEGER NOT NULL DEFAULT 0,
  failures      INTEGER NOT NULL DEFAULT 0,
  last_call_at  TEXT,
  last_error    TEXT,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS skills (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  repo              TEXT NOT NULL,
  url               TEXT NOT NULL,
  summary_en        TEXT NOT NULL,
  summary_ar        TEXT NOT NULL,
  score             INTEGER NOT NULL DEFAULT 0,
  scorecard_json    TEXT NOT NULL DEFAULT '[]',
  perms_json        TEXT NOT NULL DEFAULT '[]',
  findings_json     TEXT NOT NULL DEFAULT '[]',
  license           TEXT,
  risk              TEXT NOT NULL DEFAULT 'medium',
  status            TEXT NOT NULL DEFAULT 'discovered',
  installed_version TEXT,
  discovered_at     TEXT NOT NULL
);

-- Tamper-evident trail of every privileged or outward-facing action.
CREATE TABLE IF NOT EXISTS audit_log (
  id        TEXT PRIMARY KEY,
  actor     TEXT NOT NULL,
  action    TEXT NOT NULL,
  target    TEXT,
  meta_json TEXT NOT NULL DEFAULT '{}',
  at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at DESC);

-- Deterministic scheduled routines. Most run with no model call at all.
CREATE TABLE IF NOT EXISTS routines (
  id            TEXT PRIMARY KEY,
  employee_id   TEXT NOT NULL,
  title         TEXT NOT NULL,
  brief         TEXT NOT NULL DEFAULT '',
  -- Minutes between runs. Fixed interval keeps the scheduler zero-token.
  interval_mins INTEGER NOT NULL,
  enabled       INTEGER NOT NULL DEFAULT 1,
  last_run_at   TEXT,
  next_run_at   TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Employees the CEO created at runtime. Built-in staff live in code; these
-- live here, and the two are merged into one roster at read time.
CREATE TABLE IF NOT EXISTS custom_employees (
  id          TEXT PRIMARY KEY,
  employee_json TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  archived    INTEGER NOT NULL DEFAULT 0
);

-- Where the CEO has moved someone. Built-in and runtime employees alike keep
-- their own desk position here, so a move survives a restart.
CREATE TABLE IF NOT EXISTS desk_overrides (
  employee_id TEXT PRIMARY KEY,
  x           REAL NOT NULL,
  y           REAL NOT NULL,
  department  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- One row per signed-in device. The master access token stays the bootstrap
-- key; each device exchanges it once for a session token of its own, which
-- can be revoked without locking every other device out.
--
-- Only a hash of the token is stored, so a copy of this database does not
-- hand anyone a working credential.
CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  label        TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT,
  user_agent   TEXT NOT NULL DEFAULT '',
  created_ip   TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_sessions_hash ON sessions(token_hash);
