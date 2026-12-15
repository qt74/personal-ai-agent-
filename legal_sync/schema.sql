-- Legal Sync AI — integration-layer schema.
-- This is the SCHEMA OF THE INTEGRATION LAYER ONLY. The firm's existing case
-- management system stays the system of record; `cases.internal_ref` is the
-- foreign key back into it. Nothing here replaces or rewrites that system.
-- Written for SQLite (development) and portable to PostgreSQL (production):
-- see docs/DEPLOYMENT.md for the type mapping.

PRAGMA foreign_keys = ON;

-- Mirror of the cases the firm has authorised this layer to touch.
CREATE TABLE IF NOT EXISTS cases (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  internal_ref      TEXT UNIQUE,          -- id in the firm's own system
  case_number       TEXT NOT NULL,
  case_year         TEXT NOT NULL,
  court_name        TEXT,
  circuit           TEXT,
  case_type         TEXT,
  status            TEXT,
  subject           TEXT,
  registration_date TEXT,
  client_name       TEXT,
  responsible_lawyer TEXT,
  sync_enabled      INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE (case_number, case_year, court_name)
);
CREATE INDEX IF NOT EXISTS idx_cases_key ON cases (case_number, case_year);

CREATE TABLE IF NOT EXISTS case_parties (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id  INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  name     TEXT NOT NULL,
  role     TEXT,                          -- plaintiff | defendant | lawyer | other
  UNIQUE (case_id, name, role)
);

-- Every retrieved document. The original file is preserved byte-for-byte;
-- content_hash is the idempotency key that makes re-syncing safe.
CREATE TABLE IF NOT EXISTS documents (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id       INTEGER REFERENCES cases(id) ON DELETE SET NULL,
  source_ref    TEXT NOT NULL,            -- court-side identifier / URL path
  title         TEXT,
  doc_type      TEXT,
  content_hash  TEXT NOT NULL UNIQUE,     -- SHA-256 of original bytes
  storage_path  TEXT,                     -- immutable object storage key
  pages         INTEGER DEFAULT 1,
  ocr_applied   INTEGER NOT NULL DEFAULT 0,
  retrieved_at  TEXT NOT NULL,
  published_at  TEXT,                     -- court-side publication date
  sync_run_id   INTEGER REFERENCES sync_runs(id)
);
CREATE INDEX IF NOT EXISTS idx_documents_case ON documents (case_id);

CREATE TABLE IF NOT EXISTS extractions (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id          INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  doc_type             TEXT,
  doc_type_confidence  REAL,
  engine               TEXT NOT NULL,     -- e.g. "rules-v1" / "rules-v1+llm"
  payload_json         TEXT NOT NULL,     -- full ExtractionResult
  created_at           TEXT NOT NULL
);

-- Versioned field values. Nothing is ever overwritten in place: a new version
-- supersedes the old one, which is what makes rollback possible.
CREATE TABLE IF NOT EXISTS field_values (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id            INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  field              TEXT NOT NULL,
  value              TEXT,
  previous_value     TEXT,
  version            INTEGER NOT NULL DEFAULT 1,
  status             TEXT NOT NULL,       -- pending | applied | rejected | superseded
  confidence         REAL,
  source_document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  source_page        INTEGER,
  source_span        TEXT,
  origin             TEXT NOT NULL DEFAULT 'court_sync',
  approved_by        TEXT,
  approved_at        TEXT,
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fv_case_field ON field_values (case_id, field, status);

-- Human review queue: the only route by which sensitive values become current.
CREATE TABLE IF NOT EXISTS review_items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  kind           TEXT NOT NULL,           -- field_change | case_match | missing_data | conflict | security
  case_id        INTEGER REFERENCES cases(id) ON DELETE CASCADE,
  document_id    INTEGER REFERENCES documents(id) ON DELETE CASCADE,
  field          TEXT,
  old_value      TEXT,
  new_value      TEXT,
  confidence     REAL,
  severity       TEXT NOT NULL DEFAULT 'normal',
  reason         TEXT,
  payload_json   TEXT,
  status         TEXT NOT NULL DEFAULT 'open',   -- open | approved | rejected | reassigned
  assignee       TEXT,
  created_at     TEXT NOT NULL,
  resolved_at    TEXT,
  resolved_by    TEXT,
  resolution_note TEXT,
  field_value_id INTEGER REFERENCES field_values(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_review_status ON review_items (status, severity);

CREATE TABLE IF NOT EXISTS hearings (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id            INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  hearing_date       TEXT NOT NULL,
  hearing_time       TEXT,
  status             TEXT NOT NULL DEFAULT 'scheduled',  -- scheduled | held | postponed | cancelled
  source_document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  confirmed_by       TEXT,
  created_at         TEXT NOT NULL,
  UNIQUE (case_id, hearing_date, hearing_time)
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  mode              TEXT NOT NULL,        -- automatic | manual | case
  scope             TEXT,                 -- e.g. case id for case mode
  status            TEXT NOT NULL,        -- running | success | partial | failed | halted
  triggered_by      TEXT NOT NULL,
  started_at        TEXT NOT NULL,
  finished_at       TEXT,
  duration_ms       INTEGER,
  docs_seen         INTEGER DEFAULT 0,
  docs_new          INTEGER DEFAULT 0,
  docs_duplicate    INTEGER DEFAULT 0,
  fields_proposed   INTEGER DEFAULT 0,
  fields_applied    INTEGER DEFAULT 0,
  items_for_review  INTEGER DEFAULT 0,
  errors_json       TEXT
);

-- Append-only audit trail (see triggers below).
CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  actor       TEXT NOT NULL,              -- user id, or agent name
  action      TEXT NOT NULL,
  entity      TEXT,
  entity_id   TEXT,
  detail_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log (at);

CREATE TRIGGER IF NOT EXISTS audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TRIGGER IF NOT EXISTS audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TABLE IF NOT EXISTS security_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  kind        TEXT NOT NULL,              -- prompt_injection | unauthorised_case | anomaly
  severity    TEXT NOT NULL,              -- low | medium | high | critical
  document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  detail_json TEXT,
  status      TEXT NOT NULL DEFAULT 'open'
);

CREATE TABLE IF NOT EXISTS notifications (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        TEXT NOT NULL,
  kind      TEXT NOT NULL,
  severity  TEXT NOT NULL DEFAULT 'info',
  channel   TEXT NOT NULL DEFAULT 'in_app',
  case_id   INTEGER REFERENCES cases(id) ON DELETE CASCADE,
  recipient TEXT,
  title     TEXT NOT NULL,
  body      TEXT,
  read_at   TEXT,
  delivered INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS agent_state (
  agent        TEXT PRIMARY KEY,
  enabled      INTEGER NOT NULL DEFAULT 1,
  paused_reason TEXT,
  last_run_at  TEXT,
  last_status  TEXT,
  runs_total   INTEGER NOT NULL DEFAULT 0,
  errors_total INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  agent        TEXT NOT NULL,
  sync_run_id  INTEGER REFERENCES sync_runs(id) ON DELETE CASCADE,
  started_at   TEXT NOT NULL,
  finished_at  TEXT,
  status       TEXT NOT NULL,
  summary_json TEXT
);

-- Measured, not estimated: one row per completed manual data-entry baseline
-- and per automated run, so "time saved" on the dashboard is arithmetic over
-- real observations rather than a marketing figure.
CREATE TABLE IF NOT EXISTS time_measurements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  kind        TEXT NOT NULL,              -- manual_baseline | automated_run
  case_id     INTEGER REFERENCES cases(id) ON DELETE SET NULL,
  document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  seconds     REAL NOT NULL,
  recorded_by TEXT,
  note        TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);
