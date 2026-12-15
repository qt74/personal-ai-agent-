"""SQLite data access for the integration layer.

One connection per call keeps the stdlib HTTP server thread-safe. Postgres is
the production target (docs/DEPLOYMENT.md); the SQL here stays portable.
"""
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = Path(__file__).resolve().parent / "schema.sql"

AGENTS = [
    ("court_monitor", "Court Monitoring Agent", "وكيل مراقبة المحكمة", "read:court"),
    ("doc_intelligence", "Document Intelligence Agent", "وكيل فهم المستندات", "read:documents"),
    ("case_matcher", "Case Matching Agent", "وكيل مطابقة القضايا", "read:cases"),
    ("data_sync", "Data Entry & Synchronisation Agent", "وكيل الإدخال والمزامنة", "write:allowed_fields"),
    ("deadlines", "Legal Deadline Agent", "وكيل المواعيد", "write:hearings"),
    ("quality", "Quality Assurance Agent", "وكيل ضبط الجودة", "read:all"),
    ("security", "Security & Compliance Agent", "وكيل الأمن والالتزام", "halt:sync"),
    ("supervisor", "Supervisor & Operations Agent", "الوكيل المشرف", "orchestrate"),
]


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Store:
    def __init__(self, db_path=":memory:"):
        self.db_path = str(db_path)
        self._shared = sqlite3.connect(self.db_path) if self.db_path == ":memory:" else None
        if self._shared is not None:
            self._shared.row_factory = sqlite3.Row
        self.init()

    # -- plumbing ---------------------------------------------------------
    def conn(self):
        if self._shared is not None:
            return self._shared
        c = sqlite3.connect(self.db_path)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys = ON")
        return c

    def _commit(self, conn):
        conn.commit()
        if self._shared is None:
            conn.close()

    def close(self):
        """Release the shared in-memory connection (tests and short scripts)."""
        if self._shared is not None:
            self._shared.close()
            self._shared = None

    def init(self):
        c = self.conn()
        c.executescript(SCHEMA.read_text(encoding="utf-8"))
        for key, en, ar, perm in AGENTS:
            c.execute("INSERT OR IGNORE INTO agent_state (agent) VALUES (?)", (key,))
        self._commit(c)

    def query(self, sql, params=()):
        c = self.conn()
        try:
            rows = [dict(r) for r in c.execute(sql, params).fetchall()]
        finally:
            if self._shared is None:
                c.close()
        return rows

    def one(self, sql, params=()):
        rows = self.query(sql, params)
        return rows[0] if rows else None

    def execute(self, sql, params=()):
        c = self.conn()
        cur = c.execute(sql, params)
        rid = cur.lastrowid
        self._commit(c)
        return rid

    # -- audit ------------------------------------------------------------
    def audit(self, actor, action, entity=None, entity_id=None, detail=None):
        """Append to the immutable audit trail. Every state change calls this."""
        return self.execute(
            "INSERT INTO audit_log (at, actor, action, entity, entity_id, detail_json)"
            " VALUES (?,?,?,?,?,?)",
            (now(), actor, action, entity, str(entity_id) if entity_id is not None else None,
             json.dumps(detail, ensure_ascii=False) if detail is not None else None))

    # -- cases ------------------------------------------------------------
    def add_case(self, **kw):
        kw.setdefault("created_at", now())
        kw.setdefault("updated_at", now())
        kw.setdefault("sync_enabled", 1)
        cols = ("internal_ref", "case_number", "case_year", "court_name", "circuit",
                "case_type", "status", "subject", "registration_date", "client_name",
                "responsible_lawyer", "sync_enabled", "created_at", "updated_at")
        vals = [kw.get(c) for c in cols]
        case_id = self.execute(
            f"INSERT INTO cases ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", vals)
        for name, role in kw.get("parties", []):
            self.execute("INSERT OR IGNORE INTO case_parties (case_id, name, role) VALUES (?,?,?)",
                         (case_id, name, role))
        self.audit("system", "case.registered", "case", case_id,
                   {"case_number": kw.get("case_number"), "case_year": kw.get("case_year")})
        return case_id

    def cases(self, only_sync_enabled=False):
        sql = "SELECT * FROM cases"
        if only_sync_enabled:
            sql += " WHERE sync_enabled = 1"
        rows = self.query(sql + " ORDER BY case_year DESC, CAST(case_number AS INTEGER) DESC")
        for r in rows:
            r["parties"] = [p["name"] for p in self.query(
                "SELECT name FROM case_parties WHERE case_id = ?", (r["id"],))]
        return rows

    def case(self, case_id):
        r = self.one("SELECT * FROM cases WHERE id = ?", (case_id,))
        if r:
            r["parties"] = [p["name"] for p in self.query(
                "SELECT name, role FROM case_parties WHERE case_id = ?", (case_id,))]
        return r

    # -- documents --------------------------------------------------------
    def document_by_hash(self, content_hash):
        return self.one("SELECT * FROM documents WHERE content_hash = ?", (content_hash,))

    def add_document(self, **kw):
        cols = ("case_id", "source_ref", "title", "doc_type", "content_hash", "storage_path",
                "pages", "ocr_applied", "retrieved_at", "published_at", "sync_run_id")
        kw.setdefault("retrieved_at", now())
        return self.execute(
            f"INSERT INTO documents ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
            [kw.get(c) for c in cols])

    # -- field values -----------------------------------------------------
    def current_value(self, case_id, field):
        return self.one(
            "SELECT * FROM field_values WHERE case_id = ? AND field = ? AND status = 'applied'"
            " ORDER BY version DESC LIMIT 1", (case_id, field))

    def next_version(self, case_id, field):
        row = self.one("SELECT MAX(version) AS v FROM field_values WHERE case_id = ? AND field = ?",
                       (case_id, field))
        return (row["v"] or 0) + 1

    def add_field_value(self, case_id, field, value, status, **kw):
        current = self.current_value(case_id, field)
        fv_id = self.execute(
            "INSERT INTO field_values (case_id, field, value, previous_value, version, status,"
            " confidence, source_document_id, source_page, source_span, origin, approved_by,"
            " approved_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (case_id, field, value, current["value"] if current else None,
             self.next_version(case_id, field), status, kw.get("confidence"),
             kw.get("source_document_id"), kw.get("source_page"), kw.get("source_span"),
             kw.get("origin", "court_sync"), kw.get("approved_by"), kw.get("approved_at"), now()))
        if status == "applied" and current:
            self.execute("UPDATE field_values SET status='superseded' WHERE id = ?", (current["id"],))
        return fv_id

    # -- review -----------------------------------------------------------
    def add_review_item(self, **kw):
        cols = ("kind", "case_id", "document_id", "field", "old_value", "new_value", "confidence",
                "severity", "reason", "payload_json", "assignee", "created_at", "field_value_id")
        kw.setdefault("created_at", now())
        if isinstance(kw.get("payload_json"), (dict, list)):
            kw["payload_json"] = json.dumps(kw["payload_json"], ensure_ascii=False)
        return self.execute(
            f"INSERT INTO review_items ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
            [kw.get(c) for c in cols])

    def open_reviews(self, limit=200):
        return self.query(
            "SELECT r.*, c.case_number, c.case_year FROM review_items r"
            " LEFT JOIN cases c ON c.id = r.case_id WHERE r.status = 'open'"
            " ORDER BY CASE r.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1"
            " WHEN 'normal' THEN 2 ELSE 3 END, r.created_at LIMIT ?", (limit,))

    # -- notifications ----------------------------------------------------
    def notify(self, kind, title, body="", case_id=None, severity="info",
               channel="in_app", recipient=None):
        return self.execute(
            "INSERT INTO notifications (at, kind, severity, channel, case_id, recipient, title, body)"
            " VALUES (?,?,?,?,?,?,?,?)",
            (now(), kind, severity, channel, case_id, recipient, title, body))

    # -- settings ---------------------------------------------------------
    def setting(self, key, default=None):
        row = self.one("SELECT value FROM settings WHERE key = ?", (key,))
        return row["value"] if row else default

    def set_setting(self, key, value):
        self.execute("INSERT INTO settings (key, value) VALUES (?,?)"
                     " ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, str(value)))
