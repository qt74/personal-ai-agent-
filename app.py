#!/usr/bin/env python3
"""Personal AI OS — v0.2

Abdelrahman's private AI company. Python standard library only, no pip installs.

What is real here:
  * 10 AI employees with explicit permissions. Status is derived from actual
    task state, never simulated.
  * Three operating modes (manual / semi / autonomous_limited) + emergency stop.
  * Hard spend caps (USD and tokens, daily and monthly) that REFUSE to run,
    not just warn.
  * A money ledger that keeps realized and projected strictly apart, and
    attributes revenue to projects only — never to an employee — so nothing is
    counted twice.
  * Cost + audit logs for every run, approval and setting change.
  * Daily local backups of the database.

What is NOT here, on purpose: no employee can send anything outside, publish,
spend money, or change its own permissions, caps or the operating mode. Those
are owner-only and have no API surface reachable from a task.

Run:  python3 app.py            (http://127.0.0.1:8787)
Env:  PORT, HOST, DB_PATH, APP_TOKEN, BACKUP_DIR,
      ANTHROPIC_API_KEY / ANTHROPIC_MODEL,
      OPENAI_API_KEY / OPENAI_MODEL,
      PRICE_PER_1K_TOKENS_USD (blended rate for cost estimates)

With no API key the provider is "demo": a clearly labelled planning template.
It never pretends real model work happened. API keys are read from the
environment only — never stored in the database, never written to logs.
"""
import json
import os
import sqlite3
import urllib.error
import urllib.request
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

VERSION = "0.2.0"
ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"

MODES = ("CONSULT", "REVIEW", "IMPROVE", "EXECUTE")
#: EXECUTE means a real-world consequence. It always needs the owner's approval.
EXTERNAL_MODES = ("EXECUTE",)

OP_MODES = ("manual", "semi", "autonomous_limited")

#: Capabilities an employee may hold. Note what is absent: sending, publishing,
#: spending, and changing permissions/caps/mode. Those are owner-only.
EMPLOYEE_PERMISSIONS = ("research", "analyze", "draft", "review", "report")

#: Owner-only powers. No employee ever holds one; kept here so the UI and the
#: tests can both assert it.
OWNER_ONLY_POWERS = ("send_external", "publish", "spend", "sign_contract",
                     "change_permissions", "change_caps", "change_mode",
                     "delete_audit")

# id, name_en, name_ar, role_en, role_ar, active, permissions
EMPLOYEES = [
    ("musaid", "Musaid — Chief Executive", "مساعد — المدير التنفيذي",
     "Single point of contact. Distributes tasks, summarises the day, asks for approvals.",
     "نقطة التواصل الوحيدة. يوزّع المهام، يلخّص اليوم، ويطلب الموافقات.",
     1, "research,analyze,draft,review,report"),
    ("opportunity", "Opportunity Researcher", "باحث الفرص",
     "Market analysis, competitors, verifying that real demand exists.",
     "تحليل السوق والمنافسين والتحقق من وجود طلب حقيقي.",
     1, "research,analyze,report"),
    ("strategy", "Strategy Manager", "مدير الاستراتيجية",
     "Work plans, goals, priorities, success and kill criteria.",
     "خطط العمل والأهداف والأولويات ومعايير النجاح والإيقاف.",
     0, "analyze,draft,review,report"),
    ("content", "Content Creator", "صانع المحتوى",
     "Arabic and English scripts, posts, titles and descriptions.",
     "السكربتات والمنشورات والعناوين والأوصاف بالعربية والإنجليزية.",
     1, "draft,review"),
    ("marketing", "Publishing & Marketing", "مدير النشر والتسويق",
     "Campaign and schedule drafts. Cannot publish — drafts only.",
     "مسوّدات الحملات وجداول النشر. لا يملك صلاحية النشر — مسوّدات فقط.",
     0, "analyze,draft,report"),
    ("product", "Product Developer", "مطوّر المنتجات",
     "Sites, tools and digital products. Dormant until paying clients exist.",
     "المواقع والأدوات والمنتجات الرقمية. معطّل حتى يوجد عملاء دافعون.",
     0, "analyze,draft,review"),
    ("sales", "Sales Manager", "مدير المبيعات",
     "Prospect lists, quotes and follow-up drafts. Never sends — you send.",
     "قوائم العملاء المحتملين وعروض السعر ومسوّدات المتابعة. لا يرسل — أنت ترسل.",
     1, "research,analyze,draft,report"),
    ("finance", "Finance Manager", "المدير المالي",
     "Ledger, budget, caps, net profit. Separates realized from projected.",
     "السجل المالي والميزانية والسقوف وصافي الربح. يفصل المحقق عن المتوقع.",
     1, "analyze,report,review"),
    ("compliance", "Shariah & Legal Compliance", "الرقابة الشرعية والقانونية",
     "Reviews every activity before launch. Escalates doubt to a human expert.",
     "يراجع كل نشاط قبل إطلاقه. يرفع ما يُشك فيه إلى مختص بشري.",
     1, "research,review,report"),
    ("quality", "Quality & Security", "الجودة والأمن",
     "Testing, permissions watch, audit trail, error detection.",
     "الاختبار ومراقبة الصلاحيات وسجل التدقيق واكتشاف الأخطاء.",
     1, "review,analyze,report"),
]

DEFAULT_SETTINGS = {
    "eco": "1",
    "op_mode": "semi",            # the default you asked for
    "emergency_stop": "0",
    "cap_daily_usd": "0.50",
    "cap_monthly_usd": "10.00",
    "cap_daily_tokens": "200000",
    "cap_monthly_tokens": "4000000",
    "capital_usd": "50",          # the ceiling you set
    "usd_to_qar": "3.64",         # Qatar's peg — an assumption you can edit
    "last_backup": "",
}


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def today():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def this_month():
    return datetime.now(timezone.utc).strftime("%Y-%m")


class CapExceeded(PermissionError):
    """A spend or token cap would be breached. The run is refused."""


class Store:
    """SQLite-backed storage. One connection per call keeps it thread-safe."""

    def __init__(self, db_path):
        self.db_path = str(db_path)
        self._init()

    def _conn(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    @contextmanager
    def _db(self):
        """Commit on success, roll back on error, and always close.

        sqlite3's own connection context manager commits but never closes, which
        leaks a handle per call under the threaded server.
        """
        conn = self._conn()
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init(self):
        with self._db() as c:
            c.executescript("""
            CREATE TABLE IF NOT EXISTS agents(
              id TEXT PRIMARY KEY, name TEXT, name_ar TEXT, role TEXT);
            CREATE TABLE IF NOT EXISTS tasks(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              title TEXT NOT NULL, agent_id TEXT NOT NULL, mode TEXT NOT NULL,
              prompt TEXT NOT NULL, requires_approval INTEGER NOT NULL DEFAULT 0,
              status TEXT NOT NULL DEFAULT 'queued',
              result TEXT, provider TEXT, created_at TEXT, updated_at TEXT);
            CREATE TABLE IF NOT EXISTS memory(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              key TEXT UNIQUE NOT NULL, value TEXT NOT NULL,
              created_at TEXT, updated_at TEXT);
            CREATE TABLE IF NOT EXISTS costs(
              id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER,
              provider TEXT, model TEXT, input_tokens INTEGER,
              output_tokens INTEGER, est_cost_usd REAL, created_at TEXT);
            CREATE TABLE IF NOT EXISTS audit(
              id INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT, detail TEXT,
              created_at TEXT);
            CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE IF NOT EXISTS projects(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              name TEXT NOT NULL, name_ar TEXT,
              status TEXT NOT NULL DEFAULT 'active',
              created_at TEXT, updated_at TEXT);
            -- Money. 'state' keeps realized and projected strictly apart.
            -- project_id attributes money to a PROJECT, never to an employee,
            -- so an employee's contribution can never be counted as revenue.
            CREATE TABLE IF NOT EXISTS ledger(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              kind TEXT NOT NULL,            -- revenue | expense
              state TEXT NOT NULL,           -- realized | projected
              amount REAL NOT NULL,
              currency TEXT NOT NULL DEFAULT 'QAR',
              project_id INTEGER,
              description TEXT,
              occurred_at TEXT, created_at TEXT);
            """)
            # --- migrations (safe to re-run) ---
            cols = {r["name"] for r in c.execute("PRAGMA table_info(agents)")}
            for col, decl in (("role_ar", "TEXT"), ("active", "INTEGER DEFAULT 1"),
                              ("permissions", "TEXT DEFAULT ''")):
                if col not in cols:
                    c.execute(f"ALTER TABLE agents ADD COLUMN {col} {decl}")
            if "project_id" not in {r["name"] for r in c.execute("PRAGMA table_info(tasks)")}:
                c.execute("ALTER TABLE tasks ADD COLUMN project_id INTEGER")

            # --- seed the 10 employees ---
            for e in EMPLOYEES:
                c.execute(
                    "INSERT INTO agents(id,name,name_ar,role,role_ar,active,permissions) "
                    "VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                    "name=excluded.name, name_ar=excluded.name_ar, role=excluded.role, "
                    "role_ar=excluded.role_ar, permissions=excluded.permissions",
                    (e[0], e[1], e[2], e[3], e[4], e[5], e[6]))
            # Any agent row from an older version stays (so old tasks still
            # render) but is retired, not silently deleted.
            known = tuple(e[0] for e in EMPLOYEES)
            c.execute(
                f"UPDATE agents SET active=0, permissions='' "
                f"WHERE id NOT IN ({','.join('?' * len(known))})", known)
            for k, v in DEFAULT_SETTINGS.items():
                c.execute("INSERT OR IGNORE INTO settings VALUES (?,?)", (k, v))

    # -- audit -------------------------------------------------------------
    def audit(self, event, detail=""):
        with self._db() as c:
            c.execute("INSERT INTO audit(event,detail,created_at) VALUES (?,?,?)",
                      (event, detail, now()))

    def list_audit(self, limit=150):
        with self._db() as c:
            return [dict(r) for r in c.execute(
                "SELECT * FROM audit ORDER BY id DESC LIMIT ?", (limit,))]

    # -- settings ----------------------------------------------------------
    def get_setting(self, key, default=None):
        with self._db() as c:
            row = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
            return row["value"] if row else default

    def _float(self, key, default=0.0):
        try:
            return float(self.get_setting(key, default) or default)
        except (TypeError, ValueError):
            return float(default)

    def set_setting(self, key, value):
        """Owner-only. Reachable from the authenticated API, never from a task."""
        with self._db() as c:
            c.execute("INSERT INTO settings VALUES (?,?) "
                      "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                      (key, str(value)))
        self.audit("setting_changed", f"{key}={value}")

    def set_op_mode(self, mode):
        if mode not in OP_MODES:
            raise ValueError(f"op_mode must be one of {OP_MODES}")
        self.set_setting("op_mode", mode)
        return mode

    def emergency_stop(self, on=True):
        """Stops everything and drops the system to manual. Owner-only."""
        self.set_setting("emergency_stop", "1" if on else "0")
        if on:
            self.set_setting("op_mode", "manual")
            with self._db() as c:
                c.execute("UPDATE tasks SET status='queued', updated_at=? "
                          "WHERE status='running'", (now(),))
            self.audit("emergency_stop_engaged", "all running tasks returned to queue; mode=manual")
        else:
            self.audit("emergency_stop_released", "")
        return self.status()

    def status(self):
        return {
            "version": VERSION,
            "op_mode": self.get_setting("op_mode", "semi"),
            "emergency_stop": self.get_setting("emergency_stop", "0") == "1",
            "eco": self.get_setting("eco", "1") == "1",
            "owner_only_powers": list(OWNER_ONLY_POWERS),
        }

    # -- employees ---------------------------------------------------------
    def list_agents(self, include_retired=False):
        with self._db() as c:
            where = "" if include_retired else " WHERE active=1 OR id IN (%s)" % (
                ",".join("?" * len(EMPLOYEES)))
            args = () if include_retired else tuple(e[0] for e in EMPLOYEES)
            rows = c.execute(
                "SELECT * FROM agents" + where + " ORDER BY active DESC, id", args)
            agents = [dict(r) for r in rows]
            for a in agents:
                counts = {r["status"]: r["n"] for r in c.execute(
                    "SELECT status, COUNT(*) AS n FROM tasks WHERE agent_id=? "
                    "GROUP BY status", (a["id"],))}
                a["task_counts"] = counts
                # Derived from real task state. Never simulated.
                if not a["active"]:
                    a["status"] = "dormant"
                elif counts.get("running"):
                    a["status"] = "working"
                elif counts.get("queued"):
                    a["status"] = "waiting_approval"
                else:
                    a["status"] = "idle"
                a["permissions"] = [p for p in (a["permissions"] or "").split(",") if p]
                cost = c.execute(
                    "SELECT COALESCE(SUM(c.est_cost_usd),0) usd, "
                    "COALESCE(SUM(c.input_tokens+c.output_tokens),0) tok "
                    "FROM costs c JOIN tasks t ON t.id=c.task_id WHERE t.agent_id=?",
                    (a["id"],)).fetchone()
                a["cost_usd"] = round(cost["usd"], 6)
                a["tokens"] = cost["tok"]
            return agents

    def get_agent(self, agent_id):
        """Employee detail. Revenue is shown per PROJECT the employee worked on
        and is explicitly not attributed to the employee, so the same riyal is
        never counted twice across employees."""
        agents = [a for a in self.list_agents(include_retired=True)
                  if a["id"] == agent_id]
        if not agents:
            return None
        agent = agents[0]
        with self._db() as c:
            agent["tasks"] = [dict(r) for r in c.execute(
                "SELECT id,title,mode,status,project_id,created_at,updated_at,result "
                "FROM tasks WHERE agent_id=? ORDER BY id DESC LIMIT 50", (agent_id,))]
            agent["contributed_projects"] = [dict(r) for r in c.execute(
                "SELECT p.id, p.name, p.name_ar, COUNT(t.id) AS tasks_done, "
                "(SELECT COALESCE(SUM(amount),0) FROM ledger "
                "  WHERE project_id=p.id AND kind='revenue' AND state='realized') "
                "  AS project_realized_revenue_qar "
                "FROM projects p JOIN tasks t ON t.project_id=p.id "
                "WHERE t.agent_id=? AND t.status='done' GROUP BY p.id",
                (agent_id,))]
            agent["activity"] = [dict(r) for r in c.execute(
                "SELECT * FROM audit WHERE detail LIKE ? ORDER BY id DESC LIMIT 30",
                (f"%{agent_id}%",))]
        agent["revenue_attribution_note"] = (
            "Revenue belongs to the project, not to this employee. "
            "الإيراد يُنسب للمشروع لا للموظف، لمنع الاحتساب المزدوج.")
        return agent

    def set_agent_active(self, agent_id, active):
        with self._db() as c:
            if not c.execute("SELECT 1 FROM agents WHERE id=?", (agent_id,)).fetchone():
                raise KeyError(agent_id)
            c.execute("UPDATE agents SET active=? WHERE id=?",
                      (1 if active else 0, agent_id))
        self.audit("employee_active_changed", f"{agent_id} active={bool(active)}")
        return self.get_agent(agent_id)

    def set_agent_permissions(self, agent_id, perms):
        """Owner-only. Rejects any owner-only power outright."""
        perms = [p.strip() for p in perms if p and p.strip()]
        bad = [p for p in perms if p not in EMPLOYEE_PERMISSIONS]
        if bad:
            raise ValueError(
                f"not grantable to an employee: {', '.join(bad)}. "
                f"allowed: {', '.join(EMPLOYEE_PERMISSIONS)}")
        with self._db() as c:
            if not c.execute("SELECT 1 FROM agents WHERE id=?", (agent_id,)).fetchone():
                raise KeyError(agent_id)
            c.execute("UPDATE agents SET permissions=? WHERE id=?",
                      (",".join(perms), agent_id))
        self.audit("employee_permissions_changed", f"{agent_id}={perms}")
        return self.get_agent(agent_id)

    # -- projects ----------------------------------------------------------
    def create_project(self, name, name_ar=""):
        with self._db() as c:
            cur = c.execute("INSERT INTO projects(name,name_ar,status,created_at,"
                            "updated_at) VALUES (?,?,'active',?,?)",
                            (name, name_ar, now(), now()))
            pid = cur.lastrowid
        self.audit("project_created", f"#{pid} {name}")
        return self.get_project(pid)

    def get_project(self, project_id):
        with self._db() as c:
            row = c.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            if not row:
                return None
            p = dict(row)
            p.update(self._project_money(c, project_id))
            p["tasks_done"] = c.execute(
                "SELECT COUNT(*) n FROM tasks WHERE project_id=? AND status='done'",
                (project_id,)).fetchone()["n"]
            p["tasks_open"] = c.execute(
                "SELECT COUNT(*) n FROM tasks WHERE project_id=? AND status IN "
                "('queued','approved','running')", (project_id,)).fetchone()["n"]
            return p

    @staticmethod
    def _project_money(c, project_id):
        out = {}
        for kind in ("revenue", "expense"):
            for state in ("realized", "projected"):
                row = c.execute(
                    "SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE project_id=? "
                    "AND kind=? AND state=?", (project_id, kind, state)).fetchone()
                out[f"{state}_{kind}_qar"] = round(row["s"], 2)
        out["realized_net_qar"] = round(
            out["realized_revenue_qar"] - out["realized_expense_qar"], 2)
        return out

    def list_projects(self):
        with self._db() as c:
            ids = [r["id"] for r in c.execute("SELECT id FROM projects ORDER BY id DESC")]
        return [self.get_project(i) for i in ids]

    def set_project_status(self, project_id, status):
        if status not in ("active", "paused", "stopped"):
            raise ValueError("status must be active, paused or stopped")
        with self._db() as c:
            if not c.execute("SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone():
                raise KeyError(project_id)
            c.execute("UPDATE projects SET status=?, updated_at=? WHERE id=?",
                      (status, now(), project_id))
        self.audit("project_status_changed", f"#{project_id} -> {status}")
        return self.get_project(project_id)

    # -- ledger ------------------------------------------------------------
    def add_ledger_entry(self, kind, state, amount, currency="QAR",
                         project_id=None, description="", occurred_at=None):
        if kind not in ("revenue", "expense"):
            raise ValueError("kind must be revenue or expense")
        if state not in ("realized", "projected"):
            raise ValueError("state must be realized or projected")
        amount = float(amount)
        if amount < 0:
            raise ValueError("amount cannot be negative; use the other kind instead")
        currency = (currency or "QAR").upper()
        if currency not in ("QAR", "USD"):
            raise ValueError("currency must be QAR or USD")
        qar = amount if currency == "QAR" else round(amount * self._float("usd_to_qar", 3.64), 2)
        with self._db() as c:
            if project_id is not None and not c.execute(
                    "SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone():
                raise KeyError(f"project {project_id}")
            cur = c.execute(
                "INSERT INTO ledger(kind,state,amount,currency,project_id,description,"
                "occurred_at,created_at) VALUES (?,?,?,?,?,?,?,?)",
                (kind, state, qar, "QAR", project_id, description,
                 occurred_at or now(), now()))
            entry_id = cur.lastrowid
        self.audit("ledger_entry_added",
                   f"#{entry_id} {state} {kind} {qar} QAR"
                   + (f" project#{project_id}" if project_id else "")
                   + (f" — {description}" if description else ""))
        return self.get_ledger_entry(entry_id)

    def get_ledger_entry(self, entry_id):
        with self._db() as c:
            row = c.execute("SELECT * FROM ledger WHERE id=?", (entry_id,)).fetchone()
            return dict(row) if row else None

    def delete_ledger_entry(self, entry_id):
        with self._db() as c:
            deleted = c.execute("DELETE FROM ledger WHERE id=?", (entry_id,)).rowcount
        if deleted:
            self.audit("ledger_entry_deleted", str(entry_id))
        return bool(deleted)

    def list_ledger(self, limit=200):
        with self._db() as c:
            return [dict(r) for r in c.execute(
                "SELECT * FROM ledger ORDER BY id DESC LIMIT ?", (limit,))]

    def finance_summary(self):
        """Realized and projected never mix. AI spend is its own expense line
        and is NOT also expected in the ledger, so it is counted exactly once."""
        rate = self._float("usd_to_qar", 3.64)
        capital_usd = self._float("capital_usd", 50)
        with self._db() as c:
            def total(kind, state):
                return round(c.execute(
                    "SELECT COALESCE(SUM(amount),0) s FROM ledger "
                    "WHERE kind=? AND state=?", (kind, state)).fetchone()["s"], 2)
            realized_rev = total("revenue", "realized")
            realized_exp = total("expense", "realized")
            projected_rev = total("revenue", "projected")
            projected_exp = total("expense", "projected")
            ai = c.execute("SELECT COALESCE(SUM(est_cost_usd),0) usd, "
                           "COALESCE(SUM(input_tokens+output_tokens),0) tok "
                           "FROM costs").fetchone()
            has_any = c.execute("SELECT COUNT(*) n FROM ledger").fetchone()["n"] > 0
        # AI spend arrives in fractions of a fils. Rounding it to 2 decimals
        # here would silently erase many small runs, so the summary carries 4
        # decimals throughout and the totals add up exactly.
        ai_usd = round(ai["usd"], 6)
        ai_qar = round(ai_usd * rate, 4)
        total_exp_qar = round(realized_exp + ai_qar, 4)
        return {
            "currency": "QAR", "usd_to_qar": rate,
            "has_ledger_data": has_any,
            "capital_usd": capital_usd,
            "capital_qar": round(capital_usd * rate, 2),
            # realized — money that actually moved
            "realized": {
                "revenue_qar": realized_rev,
                "ledger_expense_qar": realized_exp,
                "ai_cost_qar": ai_qar,
                "ai_cost_usd": ai_usd,
                "total_expense_qar": total_exp_qar,
                "net_qar": round(realized_rev - total_exp_qar, 4),
            },
            # projected — a forecast. Never added to realized anywhere.
            "projected": {
                "revenue_qar": projected_rev,
                "expense_qar": projected_exp,
                "net_qar": round(projected_rev - projected_exp, 2),
                "note": "Forecast only. Not income. توقع لا إيراد محقق.",
            },
            "capital_remaining_qar": round(capital_usd * rate - total_exp_qar, 4),
            "capital_remaining_usd": round(capital_usd - ai_usd - realized_exp / rate, 4),
            "tokens_used": ai["tok"],
            "double_counting_note": (
                "AI cost is counted once, in realized.ai_cost_qar. Revenue is "
                "attributed to projects only, never to employees."),
        }

    # -- caps --------------------------------------------------------------
    def spend_window(self):
        with self._db() as c:
            d = c.execute(
                "SELECT COALESCE(SUM(est_cost_usd),0) usd, "
                "COALESCE(SUM(input_tokens+output_tokens),0) tok FROM costs "
                "WHERE substr(created_at,1,10)=?", (today(),)).fetchone()
            m = c.execute(
                "SELECT COALESCE(SUM(est_cost_usd),0) usd, "
                "COALESCE(SUM(input_tokens+output_tokens),0) tok FROM costs "
                "WHERE substr(created_at,1,7)=?", (this_month(),)).fetchone()
        return {
            "day": {"usd": round(d["usd"], 6), "tokens": d["tok"],
                    "cap_usd": self._float("cap_daily_usd", 0.5),
                    "cap_tokens": self._float("cap_daily_tokens", 200000)},
            "month": {"usd": round(m["usd"], 6), "tokens": m["tok"],
                      "cap_usd": self._float("cap_monthly_usd", 10),
                      "cap_tokens": self._float("cap_monthly_tokens", 4000000)},
        }

    def check_caps(self):
        """Raises CapExceeded when a cap is already reached. A cap of 0 is off."""
        w = self.spend_window()
        for label, win in (("daily", w["day"]), ("monthly", w["month"])):
            if win["cap_usd"] > 0 and win["usd"] >= win["cap_usd"]:
                raise CapExceeded(
                    f"{label} spend cap reached: ${win['usd']:.4f} of "
                    f"${win['cap_usd']:.2f}. Runs are stopped until you raise it.")
            if win["cap_tokens"] > 0 and win["tokens"] >= win["cap_tokens"]:
                raise CapExceeded(
                    f"{label} token cap reached: {win['tokens']:,} of "
                    f"{int(win['cap_tokens']):,}. Runs are stopped until you raise it.")
        return w

    # -- tasks -------------------------------------------------------------
    def create_task(self, title, agent_id, mode, prompt,
                    requires_approval=False, project_id=None):
        if mode not in MODES:
            raise ValueError(f"mode must be one of {MODES}")
        with self._db() as c:
            row = c.execute("SELECT * FROM agents WHERE id=?", (agent_id,)).fetchone()
            if not row:
                raise ValueError(f"unknown employee: {agent_id}")
            if not row["active"]:
                raise ValueError(
                    f"employee {agent_id} is dormant — activate them first")
            if project_id is not None and not c.execute(
                    "SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone():
                raise ValueError(f"unknown project: {project_id}")
            # An EXECUTE task touches the real world: force the approval flag on,
            # whatever the caller asked for.
            needs = 1 if (requires_approval or mode in EXTERNAL_MODES) else 0
            cur = c.execute(
                "INSERT INTO tasks(title,agent_id,mode,prompt,requires_approval,"
                "status,project_id,created_at,updated_at) VALUES (?,?,?,?,?,'queued',?,?,?)",
                (title, agent_id, mode, prompt, needs, project_id, now(), now()))
            task_id = cur.lastrowid
        self.audit("task_created", f"#{task_id} [{agent_id}/{mode}] {title}"
                   + (" (approval required)" if needs else ""))
        return self.get_task(task_id)

    def get_task(self, task_id):
        with self._db() as c:
            row = c.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
            return dict(row) if row else None

    def list_tasks(self, limit=150):
        with self._db() as c:
            return [dict(r) for r in c.execute(
                "SELECT * FROM tasks ORDER BY id DESC LIMIT ?", (limit,))]

    def _set_status(self, task_id, status, **fields):
        sets = ", ".join([f"{k}=?" for k in fields] + ["status=?", "updated_at=?"])
        with self._db() as c:
            c.execute(f"UPDATE tasks SET {sets} WHERE id=?",
                      (*fields.values(), status, now(), task_id))

    def approve_task(self, task_id):
        task = self.get_task(task_id)
        if not task:
            raise KeyError(task_id)
        if task["status"] not in ("queued", "rejected"):
            raise ValueError(f"cannot approve task in status {task['status']}")
        self._set_status(task_id, "approved")
        self.audit("task_approved", f"#{task_id} {task['title']}")
        return self.get_task(task_id)

    def reject_task(self, task_id):
        task = self.get_task(task_id)
        if not task:
            raise KeyError(task_id)
        self._set_status(task_id, "rejected")
        self.audit("task_rejected", f"#{task_id} {task['title']}")
        return self.get_task(task_id)

    def _gate_run(self, task):
        """Every reason a run may be refused, in one place."""
        if self.get_setting("emergency_stop", "0") == "1":
            raise PermissionError(
                "emergency stop is engaged — nothing runs until you release it")
        op_mode = self.get_setting("op_mode", "semi")
        approved = task["status"] == "approved"
        if op_mode == "manual" and not approved:
            raise PermissionError(
                "manual mode: every task needs your approval before it runs")
        if task["mode"] in EXTERNAL_MODES and not approved:
            raise PermissionError(
                "EXECUTE touches the real world and always needs your approval, "
                "in every operating mode")
        if task["requires_approval"] and not approved:
            raise PermissionError("task requires the owner's approval before it can run")
        self.check_caps()

    def run_task(self, task_id, provider=None):
        task = self.get_task(task_id)
        if not task:
            raise KeyError(task_id)
        if task["status"] in ("running", "done", "rejected"):
            raise ValueError(f"cannot run task in status {task['status']}")
        try:
            self._gate_run(task)
        except CapExceeded as exc:
            self.audit("run_blocked_by_cap", f"#{task_id}: {exc}")
            raise
        provider = provider or make_provider(eco=self.get_setting("eco", "1") == "1")
        memory = self.list_memory()
        self._set_status(task_id, "running")
        self.audit("task_run_started", f"#{task_id} [{task['agent_id']}] via {provider.name}")
        try:
            result = provider.run(task, memory)
        except Exception as exc:  # provider/network failure: record, don't crash
            self._set_status(task_id, "failed", result=f"Error: {exc}")
            self.audit("task_failed", f"#{task_id}: {exc}")
            return self.get_task(task_id)
        rate = float(os.environ.get("PRICE_PER_1K_TOKENS_USD", "0") or 0)
        est = round((result["input_tokens"] + result["output_tokens"]) / 1000 * rate, 6)
        with self._db() as c:
            c.execute("INSERT INTO costs(task_id,provider,model,input_tokens,"
                      "output_tokens,est_cost_usd,created_at) VALUES (?,?,?,?,?,?,?)",
                      (task_id, provider.name, result["model"],
                       result["input_tokens"], result["output_tokens"], est, now()))
        self._set_status(task_id, "done", result=result["text"], provider=provider.name)
        self.audit("task_done", f"#{task_id} [{task['agent_id']}] via "
                   f"{provider.name}/{result['model']} "
                   f"tokens={result['input_tokens']}+{result['output_tokens']} est=${est}")
        return self.get_task(task_id)

    # -- memory ------------------------------------------------------------
    def list_memory(self):
        with self._db() as c:
            return [dict(r) for r in c.execute("SELECT * FROM memory ORDER BY key")]

    def upsert_memory(self, key, value):
        with self._db() as c:
            c.execute("INSERT INTO memory(key,value,created_at,updated_at) VALUES (?,?,?,?) "
                      "ON CONFLICT(key) DO UPDATE SET value=excluded.value, "
                      "updated_at=excluded.updated_at", (key, value, now(), now()))
        self.audit("memory_saved", key)
        return [m for m in self.list_memory() if m["key"] == key][0]

    def delete_memory(self, memory_id):
        with self._db() as c:
            deleted = c.execute("DELETE FROM memory WHERE id=?", (memory_id,)).rowcount
        if deleted:
            self.audit("memory_deleted", str(memory_id))
        return bool(deleted)

    # -- costs -------------------------------------------------------------
    def cost_summary(self):
        with self._db() as c:
            rows = [dict(r) for r in c.execute(
                "SELECT * FROM costs ORDER BY id DESC LIMIT 100")]
            total = c.execute(
                "SELECT COALESCE(SUM(est_cost_usd),0) t, "
                "COALESCE(SUM(input_tokens+output_tokens),0) tok FROM costs").fetchone()
        out = {"total_est_usd": round(total["t"], 6), "total_tokens": total["tok"],
               "entries": rows, "caps": self.spend_window()}
        rate = float(os.environ.get("PRICE_PER_1K_TOKENS_USD", "0") or 0)
        if rate == 0:
            out["rate_warning"] = (
                "PRICE_PER_1K_TOKENS_USD is 0, so dollar costs read as $0. "
                "Token caps still apply. Set your provider's rate for real figures.")
        return out

    # -- backups -----------------------------------------------------------
    def backup(self, backup_dir=None):
        """Consistent copy via SQLite's own backup API."""
        bdir = Path(backup_dir or os.environ.get("BACKUP_DIR", ROOT / "backups"))
        bdir.mkdir(parents=True, exist_ok=True)
        dest = bdir / f"personal_ai_os-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}.db"
        src = self._conn()
        try:
            dst = sqlite3.connect(str(dest))
            try:
                src.backup(dst)
            finally:
                dst.close()
        finally:
            src.close()
        kept = sorted(bdir.glob("personal_ai_os-*.db"))
        for old in kept[:-14]:          # keep the last 14
            old.unlink(missing_ok=True)
        self.set_setting("last_backup", now())
        self.audit("backup_created", dest.name)
        return {"file": str(dest), "kept": len(kept[-14:])}

    def maybe_daily_backup(self):
        last = self.get_setting("last_backup", "") or ""
        if last:
            try:
                if datetime.fromisoformat(last) > datetime.now(timezone.utc) - timedelta(days=1):
                    return None
            except ValueError:
                pass
        return self.backup()

    # -- daily summary (text that Musaid reads aloud) ----------------------
    def daily_summary(self, lang="ar"):
        fin = self.finance_summary()
        agents = self.list_agents()
        projects = [p for p in self.list_projects() if p["status"] == "active"]
        with self._db() as c:
            done_today = c.execute(
                "SELECT COUNT(*) n FROM tasks WHERE status='done' AND "
                "substr(updated_at,1,10)=?", (today(),)).fetchone()["n"]
            pending = c.execute(
                "SELECT COUNT(*) n FROM tasks WHERE requires_approval=1 AND "
                "status='queued'").fetchone()["n"]
        active = sum(1 for a in agents if a["active"])
        r = fin["realized"]
        no_money = not fin["has_ledger_data"] and r["ai_cost_qar"] == 0
        # Spoken aloud, so money is rounded to fils and counts are pluralised.
        # The precise figures stay in /api/finance.
        def m(v):
            return f"{v:,.2f}"

        def ar_tasks(n):
            return ("مهمة واحدة" if n == 1 else "مهمتين" if n == 2
                    else f"{n} مهمة" if n <= 10 else f"{n} مهمة")
        if lang == "ar":
            parts = ["السلام عليكم عبدالرحمن، معك مساعد، وأنا مساعد ذكاء اصطناعي لا موظف بشري."]
            parts.append(f"الموظفون النشطون {active} من {len(agents)}، "
                         + (f"وأنجز الفريق اليوم {ar_tasks(done_today)}."
                            if done_today else "ولم تُنجز مهام اليوم."))
            parts.append(f"المشاريع النشطة {len(projects)}." if projects
                         else "لا توجد مشاريع نشطة بعد.")
            if no_money:
                parts.append("لا توجد بيانات مالية مسجّلة حتى الآن — لم يُصرف ولم يُحصّل شيء.")
            else:
                parts.append(f"الإيراد المحقق {m(r['revenue_qar'])} ريال، "
                             f"والمصروف {m(r['total_expense_qar'])} ريال، "
                             f"وصافي الربح المحقق {m(r['net_qar'])} ريال.")
                if fin["projected"]["revenue_qar"]:
                    parts.append(f"وهناك {m(fin['projected']['revenue_qar'])} ريال متوقعة — "
                                 "توقع لا إيراد محقق.")
            parts.append(("عندي قرار واحد يحتاج موافقتك." if pending == 1
                          else f"عندي {pending} قرارات تحتاج موافقتك.") if pending
                         else "لا توجد قرارات تنتظر موافقتك.")
            text = " ".join(parts)
        else:
            parts = ["Good day Abdelrahman, this is Musaid — an AI assistant, "
                     "not a human employee."]
            parts.append(f"{active} of {len(agents)} employees active; "
                         f"{done_today} tasks completed today.")
            parts.append(f"{len(projects)} active project(s)." if projects
                         else "No active projects yet.")
            if no_money:
                parts.append("No financial data recorded yet — nothing spent, nothing earned.")
            else:
                parts.append(f"Realized revenue {m(r['revenue_qar'])} QAR, "
                             f"expenses {m(r['total_expense_qar'])} QAR, "
                             f"realized net {m(r['net_qar'])} QAR.")
                if fin["projected"]["revenue_qar"]:
                    parts.append(f"{m(fin['projected']['revenue_qar'])} QAR is forecast — "
                                 "a forecast, not income.")
            parts.append(f"{pending} decision(s) need your approval." if pending
                         else "Nothing is waiting on your approval.")
            text = " ".join(parts)
        return {"lang": lang, "text": text, "is_ai": True,
                "tasks_done_today": done_today, "pending_approvals": pending,
                "active_employees": active, "active_projects": len(projects)}


# --------------------------------------------------------------------------
# Providers
# --------------------------------------------------------------------------
def _estimate_tokens(text):
    return max(1, len(text) // 4)


def _system_prompt(task, memory):
    mem = "\n".join(f"- {m['key']}: {m['value']}" for m in memory) or "(empty)"
    return (
        f"You are the '{task['agent_id']}' employee in Abdelrahman's Personal AI OS, "
        f"a private AI-run company based in Qatar. Mode: {task['mode']}.\n"
        "Rules you must follow:\n"
        "- Be concise. Separate facts from plans and estimates from realized figures.\n"
        "- Never invent results, numbers, customers or revenue.\n"
        "- You cannot send, publish, spend or sign anything. You produce drafts; "
        "the owner acts.\n"
        "- Only halal, lawful activity. Flag anything doubtful for a human expert.\n"
        "- Reply in the user's language (Arabic or English).\n"
        f"Saved memory:\n{mem}")


class DemoProvider:
    """No API key configured. Clearly labelled; does not fake model work."""
    name = "demo"
    model = "demo-template"

    def run(self, task, memory):
        text = (
            "[DEMO MODE — no model API key configured, so no AI ran.]\n\n"
            f"Task: {task['title']}\nEmployee: {task['agent_id']}  Mode: {task['mode']}\n"
            f"Prompt: {task['prompt']}\n\n"
            "Plan template:\n1. Clarify the goal and constraints.\n"
            "2. Gather evidence / inputs.\n3. Draft the deliverable.\n"
            "4. Owner review before anything is sent, spent or published.\n\n"
            "Set ANTHROPIC_API_KEY or OPENAI_API_KEY in the environment to run "
            "this task with a real model.")
        return {"text": text, "model": self.model,
                "input_tokens": _estimate_tokens(task["prompt"]),
                "output_tokens": _estimate_tokens(text)}


class AnthropicProvider:
    name = "anthropic"

    def __init__(self, api_key, eco=True):
        self.api_key = api_key
        self.model = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-4-5")
        self.max_tokens = 512 if eco else 2048

    def run(self, task, memory):
        body = json.dumps({
            "model": self.model, "max_tokens": self.max_tokens,
            "system": _system_prompt(task, memory),
            "messages": [{"role": "user", "content": task["prompt"]}],
        }).encode()
        req = urllib.request.Request(
            "https://api.anthropic.com/v1/messages", data=body, method="POST",
            headers={"content-type": "application/json",
                     "x-api-key": self.api_key,
                     "anthropic-version": "2023-06-01"})
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read())
        text = "".join(b.get("text", "") for b in data.get("content", []))
        usage = data.get("usage", {})
        return {"text": text, "model": data.get("model", self.model),
                "input_tokens": usage.get("input_tokens", _estimate_tokens(task["prompt"])),
                "output_tokens": usage.get("output_tokens", _estimate_tokens(text))}


class OpenAIProvider:
    name = "openai"

    def __init__(self, api_key, eco=True):
        self.api_key = api_key
        self.model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")
        self.max_tokens = 512 if eco else 2048

    def run(self, task, memory):
        body = json.dumps({
            "model": self.model, "max_tokens": self.max_tokens,
            "messages": [{"role": "system", "content": _system_prompt(task, memory)},
                         {"role": "user", "content": task["prompt"]}],
        }).encode()
        req = urllib.request.Request(
            "https://api.openai.com/v1/chat/completions", data=body, method="POST",
            headers={"content-type": "application/json",
                     "Authorization": f"Bearer {self.api_key}"})
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read())
        text = data["choices"][0]["message"]["content"]
        usage = data.get("usage", {})
        return {"text": text, "model": data.get("model", self.model),
                "input_tokens": usage.get("prompt_tokens", _estimate_tokens(task["prompt"])),
                "output_tokens": usage.get("completion_tokens", _estimate_tokens(text))}


def make_provider(eco=True):
    if os.environ.get("ANTHROPIC_API_KEY"):
        return AnthropicProvider(os.environ["ANTHROPIC_API_KEY"], eco=eco)
    if os.environ.get("OPENAI_API_KEY"):
        return OpenAIProvider(os.environ["OPENAI_API_KEY"], eco=eco)
    return DemoProvider()


# --------------------------------------------------------------------------
# HTTP layer
# --------------------------------------------------------------------------
#: Settings the owner may change through the API. Anything else is rejected,
#: so a typo cannot silently create a setting that nothing reads.
WRITABLE_SETTINGS = ("eco", "cap_daily_usd", "cap_monthly_usd", "cap_daily_tokens",
                     "cap_monthly_tokens", "capital_usd", "usd_to_qar")


def make_handler(store):
    app_token = os.environ.get("APP_TOKEN", "")

    class Handler(BaseHTTPRequestHandler):
        server_version = f"PersonalAiOS/{VERSION}"

        def log_message(self, *args):  # keep the console quiet
            pass

        def _send(self, code, body, content_type="application/json"):
            data = body if isinstance(body, bytes) else (
                json.dumps(body, ensure_ascii=False).encode()
                if content_type == "application/json" else body.encode())
            self.send_response(code)
            self.send_header("Content-Type", content_type + "; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            self.wfile.write(data)

        def _body(self):
            length = int(self.headers.get("Content-Length") or 0)
            if not length:
                return {}
            try:
                return json.loads(self.rfile.read(length) or b"{}")
            except json.JSONDecodeError:
                return {}

        def _authorized(self):
            if not app_token:
                return True
            return (self.headers.get("X-App-Token") == app_token or
                    self.headers.get("Authorization") == f"Bearer {app_token}")

        # -- GET ----------------------------------------------------------
        def do_GET(self):
            parsed = urlparse(self.path)
            path = parsed.path
            if path.startswith("/api/"):
                if not self._authorized():
                    return self._send(401, {"error": "unauthorized"})
                parts = path.strip("/").split("/")
                if len(parts) == 3 and parts[1] == "employees":
                    agent = store.get_agent(parts[2])
                    return self._send(200, agent) if agent else self._send(
                        404, {"error": "not found"})
                if len(parts) == 3 and parts[1] == "projects":
                    try:
                        project = store.get_project(int(parts[2]))
                    except ValueError:
                        return self._send(400, {"error": "bad project id"})
                    return self._send(200, project) if project else self._send(
                        404, {"error": "not found"})
                routes = {
                    "/api/health": lambda: {
                        "ok": True, "provider": make_provider().name, **store.status()},
                    "/api/status": store.status,
                    "/api/employees": store.list_agents,
                    "/api/agents": store.list_agents,       # kept for compatibility
                    "/api/projects": store.list_projects,
                    "/api/tasks": store.list_tasks,
                    "/api/memory": store.list_memory,
                    "/api/costs": store.cost_summary,
                    "/api/caps": store.spend_window,
                    "/api/finance": store.finance_summary,
                    "/api/ledger": store.list_ledger,
                    "/api/audit": store.list_audit,
                    "/api/summary": lambda: store.daily_summary(
                        "ar" if "lang=ar" in (parsed.query or "") else "en"),
                }
                if path in routes:
                    return self._send(200, routes[path]())
                return self._send(404, {"error": "not found"})
            return self._serve_static(path)

        def _serve_static(self, path):
            name = "index.html" if path in ("/", "") else path.lstrip("/")
            file = (STATIC / name).resolve()
            root = STATIC.resolve()
            if root not in file.parents and file != root:
                return self._send(403, {"error": "forbidden"})
            if not file.is_file():
                return self._send(404, {"error": "not found"})
            types = {".html": "text/html", ".js": "text/javascript",
                     ".css": "text/css", ".json": "application/manifest+json",
                     ".svg": "image/svg+xml"}
            return self._send(200, file.read_bytes(),
                              types.get(file.suffix, "text/plain"))

        # -- POST ---------------------------------------------------------
        def do_POST(self):
            path = urlparse(self.path).path
            if not self._authorized():
                return self._send(401, {"error": "unauthorized"})
            body = self._body()
            try:
                store.maybe_daily_backup()
                result = self._route_post(path, body)
                if result is not None:
                    return self._send(result[0], result[1])
            except CapExceeded as exc:
                return self._send(429, {"error": str(exc), "cap_exceeded": True})
            except PermissionError as exc:
                return self._send(409, {"error": str(exc)})
            except KeyError as exc:
                return self._send(404, {"error": f"not found: {exc}"})
            except (ValueError, TypeError) as exc:
                return self._send(400, {"error": str(exc)})
            return self._send(404, {"error": "not found"})

        def _route_post(self, path, body):
            if path == "/api/tasks":
                return 201, store.create_task(
                    body["title"], body.get("agent_id", "musaid"),
                    body.get("mode", "CONSULT"), body["prompt"],
                    bool(body.get("requires_approval")), body.get("project_id"))
            if path == "/api/memory":
                return 201, store.upsert_memory(body["key"], body["value"])
            if path == "/api/projects":
                return 201, store.create_project(body["name"], body.get("name_ar", ""))
            if path == "/api/ledger":
                return 201, store.add_ledger_entry(
                    body["kind"], body["state"], body["amount"],
                    body.get("currency", "QAR"), body.get("project_id"),
                    body.get("description", ""), body.get("occurred_at"))
            if path == "/api/settings":
                bad = [k for k in body if k not in WRITABLE_SETTINGS]
                if bad:
                    raise ValueError(
                        f"not writable: {', '.join(bad)}. writable: "
                        f"{', '.join(WRITABLE_SETTINGS)}")
                for k, v in body.items():
                    store.set_setting(k, "1" if (k == "eco" and v is True) else
                                      "0" if (k == "eco" and v is False) else v)
                return 200, {"settings": {k: store.get_setting(k) for k in WRITABLE_SETTINGS}}
            if path == "/api/settings/eco":          # kept for compatibility
                store.set_setting("eco", "1" if body.get("eco") else "0")
                return 200, {"eco": bool(body.get("eco"))}
            if path == "/api/settings/op_mode":
                return 200, {"op_mode": store.set_op_mode(body.get("op_mode", ""))}
            if path == "/api/emergency_stop":
                return 200, store.emergency_stop(bool(body.get("on", True)))
            if path == "/api/backup":
                return 200, store.backup()
            parts = path.strip("/").split("/")
            if len(parts) == 4 and parts[1] == "tasks":
                task_id, action = int(parts[2]), parts[3]
                actions = {"approve": store.approve_task, "reject": store.reject_task,
                           "run": store.run_task}
                if action in actions:
                    return 200, actions[action](task_id)
            if len(parts) == 4 and parts[1] == "employees":
                agent_id, action = parts[2], parts[3]
                if action == "activate":
                    return 200, store.set_agent_active(agent_id, True)
                if action == "deactivate":
                    return 200, store.set_agent_active(agent_id, False)
                if action == "permissions":
                    return 200, store.set_agent_permissions(
                        agent_id, body.get("permissions", []))
            if len(parts) == 4 and parts[1] == "projects" and parts[3] == "status":
                return 200, store.set_project_status(int(parts[2]), body.get("status", ""))
            return None

        # -- DELETE -------------------------------------------------------
        def do_DELETE(self):
            path = urlparse(self.path).path
            if not self._authorized():
                return self._send(401, {"error": "unauthorized"})
            parts = path.strip("/").split("/")
            try:
                if len(parts) == 3 and parts[1] == "memory":
                    if store.delete_memory(int(parts[2])):
                        return self._send(200, {"deleted": True})
                if len(parts) == 3 and parts[1] == "ledger":
                    if store.delete_ledger_entry(int(parts[2])):
                        return self._send(200, {"deleted": True})
            except ValueError:
                return self._send(400, {"error": "bad id"})
            return self._send(404, {"error": "not found"})

    return Handler


def main():
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8787"))
    db_path = os.environ.get("DB_PATH", str(ROOT / "personal_ai_os.db"))
    store = Store(db_path)
    store.maybe_daily_backup()
    provider = make_provider().name
    store.audit("server_started", f"{host}:{port} provider={provider} v{VERSION}")
    if not os.environ.get("APP_TOKEN") and host not in ("127.0.0.1", "localhost"):
        print("WARNING: APP_TOKEN is not set and you are not bound to localhost. "
              "Anyone who can reach this port controls the company. Set APP_TOKEN.")
    print(f"Personal AI OS v{VERSION} — http://{host}:{port} (provider: {provider})")
    ThreadingHTTPServer((host, port), make_handler(store)).serve_forever()


if __name__ == "__main__":
    main()
