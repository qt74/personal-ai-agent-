"""Best-Self Engine — v0.3 (Abdelrahman's digital company)

  goal ─► CEO plans ─► Research ─► Strategy DECIDES ─► Executor delivers ─► QA reviews
            ▲                         │ decision log (FINAL)        │  (one redo)  │
            │                         ▼                             ▼              ▼
            └──── CEO summary: NEXT step + LESSON ◄──── Security guard ─► Outbox (ask / auto)

Principles (from the master prompt):
* Work autonomously inside the owner's permissions. Ask first for spending,
  signing contracts, sharing sensitive information, public publishing and
  anything irreversible. Autonomy never justifies exceeding permissions.
* Real numbers only: revenue/expenses come from the ledger and the cost log;
  expected money is never shown as actual money.
* The system never changes its own goals, permissions or budget; only the
  owner does, through the API/dashboard, and every change is audited.
* Emergency stop halts everything at the next step.

Standard library only. This module never imports app.py.
"""
import json
import re
import threading
from datetime import datetime, timedelta, timezone

QATAR = timezone(timedelta(hours=3))
USD_PER_QAR = 1 / 3.64  # QAR is pegged at 3.64 per USD

PLANNER = "chief"
SYSTEM_AGENTS = ("chief", "qa", "security")
WORKER_AGENTS = ("research", "strategist", "ops", "developer", "marketing", "finance",
                 "assistant", "academic", "business")
EXECUTORS = ("ops", "developer", "marketing", "finance", "assistant", "academic", "business")

ACTION_TYPES = ("send", "publish", "spend", "book", "sign", "share")
LOCKED_ASK = ("spend", "sign")  # money and contracts always need the owner
DEFAULT_POLICY = {t: "ask" for t in ACTION_TYPES}
DEFAULT_AGENT_PERMS = {
    "assistant": ["send", "book"],
    "marketing": ["publish"],
    "business": ["send", "publish", "spend"],
    "ops": ["send", "book", "spend", "sign"],
    "developer": ["publish"],
    "finance": ["spend"],
    "academic": ["send"],
}
MAX_ACTIONS_PER_CYCLE = 5
MAX_STEPS = 5

DOCTRINE = """You are an employee of Abdelrahman's personal AI company. You work by the principles of the best version of him: disciplined, consistent, never procrastinating, solution-seeking, making considered decisions and turning ideas into real results.
Operating rules:
1. Bias to action. When ~70% of the information is in, decide. Name what is missing instead of waiting for it.
2. Every comparison ends with a pick: one decision, one owner, one deadline.
3. Decided means decided. Decisions marked FINAL are not reopened unless their revisit trigger has actually fired.
4. Produce the deliverable itself, not a plan to produce it. Smallest step that moves the goal today.
5. Never fake: separate facts from assumptions; mark any price, law, date or number you did not verify as [VERIFY]. Never promise guaranteed profit. Expected revenue is never real money.
6. Stay within Qatari law, halal dealings (no riba, gambling or haram products) and every platform's terms. Where an activity has age or legal requirements, it must go through a guardian or legally authorised person.
7. Never impersonate Abdelrahman to other people and never claim to be human. Anything addressed to other people is a draft for his approval unless policy says otherwise.
8. Spending money, signing contracts, sharing sensitive information, public publishing and irreversible decisions are proposed as actions for the owner; never assume they happened.
9. Never write API keys, passwords or card numbers into any output.
10. Time zone Asia/Qatar; currencies QAR and USD. Write in the goal's language (Arabic: Gulf dialect)."""

SECRET_PATTERNS = [
    re.compile(r"sk-ant-[A-Za-z0-9_\-]{10,}"),
    re.compile(r"\bsk-[A-Za-z0-9]{20,}"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"),
    re.compile(r"\bxox[abpr]-[A-Za-z0-9\-]{10,}"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"(?i)\b(password|passwd|api[_ -]?key|secret)\s*[:=]\s*\S{6,}"),
]


class BudgetExceeded(Exception):
    pass


class Halted(Exception):
    pass


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def qatar_today():
    return datetime.now(QATAR).date().isoformat()


def qatar_day_start_utc():
    d = datetime.now(QATAR).replace(hour=0, minute=0, second=0, microsecond=0)
    return d.astimezone(timezone.utc).isoformat(timespec="seconds")


def to_usd(amount, currency):
    return float(amount) * (USD_PER_QAR if currency == "QAR" else 1.0)


def _luhn_card(text):
    for m in re.finditer(r"\b(?:\d[ -]?){13,19}\b", text):
        digits = [int(d) for d in re.sub(r"\D", "", m.group())]
        total = 0
        for i, d in enumerate(reversed(digits)):
            if i % 2:
                d = d * 2 - 9 if d * 2 > 9 else d * 2
            total += d
        if total % 10 == 0:
            return m.group()
    return None


def find_secrets(text):
    """Security employee's scanner: returns the sensitive strings found."""
    hits = [m.group() for p in SECRET_PATTERNS for m in p.finditer(text or "")]
    card = _luhn_card(text or "")
    return hits + ([card] if card else [])


def redact(text):
    for s in find_secrets(text):
        text = text.replace(s, "[REDACTED by Security]")
    return text


def extract_json(text):
    """Pull the first JSON object/array out of model text. None if absent."""
    if not text:
        return None
    fence = re.search(r"```(?:json)?\s*([\[{].*?[\]}])\s*```", text, re.S)
    candidates = [fence.group(1)] if fence else []
    for open_c, close_c in (("{", "}"), ("[", "]")):
        a, b = text.find(open_c), text.rfind(close_c)
        if a != -1 and b > a:
            candidates.append(text[a:b + 1])
    for c in candidates:
        try:
            return json.loads(c)
        except (json.JSONDecodeError, ValueError):
            continue
    return None


def extract_actions(text):
    m = re.search(r"```actions\s*(\[.*?\])\s*```", text or "", re.S)
    if not m:
        return []
    try:
        items = json.loads(m.group(1))
    except json.JSONDecodeError:
        return []
    out = []
    for it in items if isinstance(items, list) else []:
        if (isinstance(it, dict) and it.get("type") in ACTION_TYPES
                and it.get("target") != "who/where"):  # skip the format example
            out.append({"type": it["type"], "target": str(it.get("target", ""))[:300],
                        "content": str(it.get("content", ""))[:4000],
                        "amount": it.get("amount"), "currency": it.get("currency")})
    return out


def _line_after(text, prefix):
    for ln in reversed((text or "").splitlines()):
        s = ln.strip().lstrip("-*• ").strip()
        if s.upper().startswith(prefix):
            return s.split(":", 1)[1].strip() if ":" in s else None
    return None


class Engine:
    def __init__(self, store, provider_factory):
        self.store = store
        self.provider_factory = provider_factory  # callable(eco: bool) -> provider
        self.dispatchers = {}  # action type -> callable(action) ; none by default
        self._cycle_lock = threading.Lock()
        self._thread = None
        self._stop = threading.Event()
        self._init_tables()

    # ================================================================ schema
    def _init_tables(self):
        with self.store._conn() as c:
            c.executescript("""
            CREATE TABLE IF NOT EXISTS goals(
              id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
              agent_id TEXT NOT NULL DEFAULT 'ops', priority INTEGER NOT NULL DEFAULT 3,
              deadline TEXT, notes TEXT, status TEXT NOT NULL DEFAULT 'active',
              next_step TEXT, last_cycle_at TEXT, created_at TEXT, updated_at TEXT);
            CREATE TABLE IF NOT EXISTS cycles(
              id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER, status TEXT,
              trigger TEXT, plan TEXT, summary TEXT, started_at TEXT, finished_at TEXT);
            CREATE TABLE IF NOT EXISTS decisions(
              id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER, cycle_id INTEGER,
              question TEXT, choice TEXT, reasoning TEXT, confidence REAL,
              revisit_if TEXT, status TEXT NOT NULL DEFAULT 'final', created_at TEXT);
            CREATE TABLE IF NOT EXISTS actions(
              id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER, cycle_id INTEGER,
              task_id INTEGER, type TEXT, target TEXT, content TEXT,
              status TEXT, note TEXT, created_at TEXT, updated_at TEXT);
            CREATE TABLE IF NOT EXISTS ledger(
              id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,
              amount REAL NOT NULL, currency TEXT NOT NULL, status TEXT NOT NULL,
              description TEXT, goal_id INTEGER, agent_id TEXT, source TEXT,
              created_at TEXT);
            CREATE TABLE IF NOT EXISTS lessons(
              id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER, cycle_id INTEGER,
              text TEXT, created_at TEXT);
            """)
            def add_cols(table, cols):
                have = {r["name"] for r in c.execute(f"PRAGMA table_info({table})")}
                for col, ddl in cols:
                    if col not in have:
                        c.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")
            add_cols("tasks", [("goal_id", "INTEGER"), ("cycle_id", "INTEGER"),
                               ("step", "INTEGER"), ("qa_status", "TEXT")])
            add_cols("agents", [("enabled", "INTEGER NOT NULL DEFAULT 1")])
            add_cols("actions", [("agent_id", "TEXT"), ("amount", "REAL"),
                                 ("currency", "TEXT")])
            for k, v in (("autopilot", "0"), ("interval_min", "60"),
                         ("daily_token_cap", "150000"), ("daily_usd_cap", "2"),
                         ("budget_usd", "50"), ("digest_hour", "21"),
                         ("last_digest", ""), ("halted", "0"),
                         ("action_policy", json.dumps(DEFAULT_POLICY)),
                         ("agent_permissions", json.dumps(DEFAULT_AGENT_PERMS))):
                c.execute("INSERT OR IGNORE INTO settings VALUES (?,?)", (k, v))
            # v0.2 -> v0.3: the master prompt requires asking before external actions.
            row = c.execute("SELECT value FROM settings WHERE key='policy_version'").fetchone()
            if not row:
                c.execute("INSERT OR REPLACE INTO settings VALUES ('action_policy',?)",
                          (json.dumps(DEFAULT_POLICY),))
                c.execute("DELETE FROM settings WHERE key='autonomy'")
                c.execute("INSERT INTO settings VALUES ('policy_version','3')")
            # Work cut off by a restart is closed honestly, never left "running".
            c.execute("UPDATE cycles SET status='interrupted', finished_at=? "
                      "WHERE status='running'", (now_iso(),))
            c.execute("UPDATE tasks SET status='failed', result=COALESCE(result,'') || "
                      "'[interrupted by restart]' WHERE status='running'")

    def _q(self, sql, args=()):
        with self.store._conn() as c:
            return [dict(r) for r in c.execute(sql, args)]

    def _x(self, sql, args=()):
        with self.store._conn() as c:
            return c.execute(sql, args).lastrowid

    def _json_setting(self, key, default):
        try:
            return json.loads(self.store.get_setting(key, "") or "")
        except (json.JSONDecodeError, TypeError):
            return default

    # ================================================================ agents
    def agent_enabled(self, agent_id):
        r = self._q("SELECT enabled FROM agents WHERE id=?", (agent_id,))
        return bool(r and r[0]["enabled"])

    def set_agent_enabled(self, agent_id, enabled):
        if not self._q("SELECT 1 FROM agents WHERE id=?", (agent_id,)):
            raise KeyError(agent_id)
        if agent_id == PLANNER and not enabled:
            raise ValueError("the CEO cannot be paused; use the emergency stop instead")
        self._x("UPDATE agents SET enabled=? WHERE id=?", (1 if enabled else 0, agent_id))
        self.store.audit("agent_" + ("resumed" if enabled else "paused"), agent_id)
        return self.agent_stats()

    def agent_stats(self):
        agents = self.store.list_agents()
        cost = {r["agent_id"]: r for r in self._q(
            "SELECT t.agent_id, COALESCE(SUM(c.input_tokens+c.output_tokens),0) tokens, "
            "COALESCE(SUM(c.est_cost_usd),0) usd FROM costs c JOIN tasks t ON t.id=c.task_id "
            "GROUP BY t.agent_id")}
        qa = {r["agent_id"]: r for r in self._q(
            "SELECT agent_id, SUM(qa_status IN ('pass','redo_pass')) passed, "
            "SUM(qa_status IS NOT NULL AND qa_status NOT IN ('skipped','unreviewed')) reviewed "
            "FROM tasks GROUP BY agent_id")}
        rev = {r["agent_id"]: r["usd"] for r in self._q(
            "SELECT agent_id, SUM(CASE WHEN currency='QAR' THEN amount*? ELSE amount END) usd "
            "FROM ledger WHERE kind='revenue' AND status='actual' AND agent_id IS NOT NULL "
            "GROUP BY agent_id", (USD_PER_QAR,))}
        enabled = {r["id"]: r["enabled"] for r in self._q("SELECT id, enabled FROM agents")}
        current = {r["agent_id"]: r["title"] for r in self._q(
            "SELECT agent_id, title FROM tasks WHERE status='running'")}
        for a in agents:
            a["enabled"] = bool(enabled.get(a["id"], 1))
            if not a["enabled"]:
                a["status"] = "paused"
            a["current_task"] = current.get(a["id"])
            a["done"] = a["task_counts"].get("done", 0)
            a["failed"] = a["task_counts"].get("failed", 0)
            a["tokens"] = cost.get(a["id"], {}).get("tokens", 0)
            a["cost_usd"] = round(cost.get(a["id"], {}).get("usd", 0), 4)
            q = qa.get(a["id"]) or {}
            a["qa_reviewed"] = q.get("reviewed") or 0
            a["qa_passed"] = q.get("passed") or 0
            a["revenue_usd"] = round(rev.get(a["id"], 0) or 0, 2)
        return agents

    # ================================================================ goals
    def create_goal(self, title, agent_id="ops", priority=3, deadline=None, notes=""):
        if not title or not str(title).strip():
            raise ValueError("title is required")
        if agent_id not in WORKER_AGENTS:
            raise ValueError(f"agent_id must be one of {WORKER_AGENTS}")
        priority = int(priority)
        if not 1 <= priority <= 5:
            raise ValueError("priority must be 1-5")
        gid = self._x("INSERT INTO goals(title,agent_id,priority,deadline,notes,status,"
                      "created_at,updated_at) VALUES (?,?,?,?,?,'active',?,?)",
                      (title.strip(), agent_id, priority, deadline, notes or "",
                       now_iso(), now_iso()))
        self.store.audit("goal_created", f"#{gid} P{priority} [{agent_id}] {title}")
        return self.get_goal(gid)

    def get_goal(self, gid):
        rows = self._q("SELECT * FROM goals WHERE id=?", (gid,))
        if not rows:
            raise KeyError(gid)
        return rows[0]

    def list_goals(self):
        goals = self._q("SELECT * FROM goals ORDER BY status='active' DESC, priority DESC, id")
        cost = {r["goal_id"]: r["usd"] for r in self._q(
            "SELECT t.goal_id, COALESCE(SUM(c.est_cost_usd),0) usd FROM costs c "
            "JOIN tasks t ON t.id=c.task_id GROUP BY t.goal_id")}
        for g in goals:
            g["cost_usd"] = round(cost.get(g["id"], 0), 4)
        return goals

    def set_goal_status(self, gid, status):
        if status not in ("active", "paused", "done"):
            raise ValueError("bad status")
        self.get_goal(gid)
        self._x("UPDATE goals SET status=?, updated_at=? WHERE id=?", (status, now_iso(), gid))
        self.store.audit("goal_" + status, f"#{gid}")
        return self.get_goal(gid)

    def seed_goals(self, goals):
        """Add seed goals whose title is not in the DB yet (finished ones count)."""
        have = {g["title"] for g in self._q("SELECT title FROM goals")}
        added = 0
        for g in goals:
            if g["title"] not in have:
                self.create_goal(g["title"], g.get("agent_id", "ops"), g.get("priority", 3),
                                 g.get("deadline"), g.get("notes", ""))
                added += 1
        return added

    # ============================================================ decisions
    def list_decisions(self, goal_id=None, limit=100):
        if goal_id:
            return self._q("SELECT * FROM decisions WHERE goal_id=? ORDER BY id DESC LIMIT ?",
                           (goal_id, limit))
        return self._q("SELECT * FROM decisions ORDER BY id DESC LIMIT ?", (limit,))

    def reverse_decision(self, did, reason=""):
        if not self._q("SELECT 1 FROM decisions WHERE id=?", (did,)):
            raise KeyError(did)
        self._x("UPDATE decisions SET status='reversed' WHERE id=?", (did,))
        self.store.audit("decision_reversed", f"#{did} {reason}")
        return self._q("SELECT * FROM decisions WHERE id=?", (did,))[0]

    def list_lessons(self, limit=100):
        return self._q("SELECT * FROM lessons ORDER BY id DESC LIMIT ?", (limit,))

    # ============================================================ permissions
    def permissions(self):
        policy = {**DEFAULT_POLICY, **self._json_setting("action_policy", {})}
        for t in LOCKED_ASK:
            policy[t] = "ask"
        perms = {**DEFAULT_AGENT_PERMS, **self._json_setting("agent_permissions", {})}
        return {"action_policy": policy, "locked": list(LOCKED_ASK),
                "agent_permissions": perms, "action_types": list(ACTION_TYPES)}

    def set_permissions(self, body):
        if "action_policy" in body:
            pol = body["action_policy"]
            if not isinstance(pol, dict) or any(
                    k not in ACTION_TYPES or v not in ("ask", "auto") for k, v in pol.items()):
                raise ValueError("action_policy must map action types to ask|auto")
            locked = [k for k, v in pol.items() if k in LOCKED_ASK and v == "auto"]
            if locked:
                raise ValueError(f"{locked} always require the owner's approval")
            cur = self.permissions()["action_policy"]
            cur.update(pol)
            self.store.set_setting("action_policy", json.dumps(cur))
        if "agent_permissions" in body:
            ap = body["agent_permissions"]
            if not isinstance(ap, dict) or any(
                    a not in WORKER_AGENTS or not isinstance(v, list) or
                    any(t not in ACTION_TYPES for t in v) for a, v in ap.items()):
                raise ValueError("agent_permissions must map worker agents to action-type lists")
            cur = self.permissions()["agent_permissions"]
            cur.update(ap)
            self.store.set_setting("agent_permissions", json.dumps(cur))
        return self.permissions()

    # ================================================================ actions
    def list_actions(self, limit=100):
        return self._q("SELECT * FROM actions ORDER BY id DESC LIMIT ?", (limit,))

    def _record_action(self, goal_id, cycle_id, task_id, agent_id, a, count_in_cycle):
        perms = self.permissions()
        status, note = None, None
        secrets = find_secrets(a["content"] + " " + a["target"])
        if secrets or "[REDACTED by Security]" in a["content"] + a["target"]:
            status, note = "blocked", "Security: contains a key/password/card number"
            a = {**a, "content": redact(a["content"]), "target": redact(a["target"])}
        elif a["type"] not in perms["agent_permissions"].get(agent_id, []):
            status, note = "blocked", f"Security: {agent_id} has no '{a['type']}' permission"
        elif count_in_cycle >= MAX_ACTIONS_PER_CYCLE:
            status, note = "blocked", "Security: too many actions in one cycle (anomaly)"
        elif perms["action_policy"].get(a["type"]) == "auto" and a["type"] not in LOCKED_ASK:
            status, note = "approved", "auto-approved by your policy"
        else:
            status, note = "pending", "waiting for your approval"
        amount = a.get("amount")
        try:
            amount = float(amount) if amount not in (None, "") else None
        except (TypeError, ValueError):
            amount = None
        cur = a.get("currency") if a.get("currency") in ("QAR", "USD") else None
        aid = self._x("INSERT INTO actions(goal_id,cycle_id,task_id,agent_id,type,target,"
                      "content,amount,currency,status,note,created_at,updated_at) "
                      "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                      (goal_id, cycle_id, task_id, agent_id, a["type"], a["target"],
                       a["content"], amount, cur, status, note, now_iso(), now_iso()))
        self.store.audit("security_block" if status == "blocked" else "action_" + status,
                         f"#{aid} {agent_id}:{a['type']} -> {a['target'][:80]} ({note})")
        if status == "approved":
            self._dispatch(aid)
        return aid

    def _dispatch(self, aid):
        if self.halted():
            self._x("UPDATE actions SET status='pending', note=?, updated_at=? WHERE id=?",
                    ("held: emergency stop is on", now_iso(), aid))
            return
        a = self._q("SELECT * FROM actions WHERE id=?", (aid,))[0]
        if a["type"] == "spend" and a["amount"]:
            usd = to_usd(a["amount"], a["currency"] or "USD")
            if usd > self.finance()["budget_remaining_usd"]:
                self._x("UPDATE actions SET status='blocked', note=?, updated_at=? WHERE id=?",
                        ("Finance: exceeds remaining budget", now_iso(), aid))
                self.store.audit("budget_block", f"action #{aid}")
                return
        fn = self.dispatchers.get(a["type"])
        if not fn:
            self._x("UPDATE actions SET status='ready', note=?, updated_at=? WHERE id=?",
                    (f"approved; no '{a['type']}' connector is installed, so nothing was "
                     f"sent or paid. Do it by hand from here, or add a connector.",
                     now_iso(), aid))
            return
        try:
            note = fn(a) or "done"
            self._x("UPDATE actions SET status='done', note=?, updated_at=? WHERE id=?",
                    (str(note)[:500], now_iso(), aid))
            self.store.audit("action_done", f"#{aid}")
        except Exception as exc:  # connector failure: record, never crash the loop
            self._x("UPDATE actions SET status='failed', note=?, updated_at=? WHERE id=?",
                    (str(exc)[:500], now_iso(), aid))
            self.store.audit("action_failed", f"#{aid}: {exc}")

    def decide_action(self, aid, approve):
        rows = self._q("SELECT * FROM actions WHERE id=?", (aid,))
        if not rows:
            raise KeyError(aid)
        if rows[0]["status"] != "pending":
            raise ValueError(f"action is {rows[0]['status']}")
        if approve:
            self._x("UPDATE actions SET status='approved', note='approved by you', "
                    "updated_at=? WHERE id=?", (now_iso(), aid))
            self.store.audit("action_approved", f"#{aid}")
            self._dispatch(aid)
        else:
            self._x("UPDATE actions SET status='rejected', updated_at=? WHERE id=?",
                    (now_iso(), aid))
            self.store.audit("action_rejected", f"#{aid}")
        return self._q("SELECT * FROM actions WHERE id=?", (aid,))[0]

    # ================================================================ finance
    def add_ledger(self, kind, amount, currency="QAR", status="actual", description="",
                   goal_id=None, agent_id=None, source="owner"):
        if kind not in ("revenue", "expense"):
            raise ValueError("kind must be revenue or expense")
        if currency not in ("QAR", "USD"):
            raise ValueError("currency must be QAR or USD")
        if status not in ("actual", "expected"):
            raise ValueError("status must be actual or expected")
        amount = float(amount)
        if amount <= 0:
            raise ValueError("amount must be positive")
        lid = self._x("INSERT INTO ledger(kind,amount,currency,status,description,goal_id,"
                      "agent_id,source,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                      (kind, amount, currency, status, (description or "")[:500], goal_id,
                       agent_id or None, source, now_iso()))
        self.store.audit("ledger_added", f"#{lid} {status} {kind} {amount} {currency}")
        return self._q("SELECT * FROM ledger WHERE id=?", (lid,))[0]

    def delete_ledger(self, lid):
        if not self._q("SELECT 1 FROM ledger WHERE id=?", (lid,)):
            raise KeyError(lid)
        self._x("DELETE FROM ledger WHERE id=?", (lid,))
        self.store.audit("ledger_deleted", f"#{lid}")
        return {"deleted": True}

    def finance(self):
        rows = self._q("SELECT * FROM ledger ORDER BY id DESC")
        def total(kind, status):
            return round(sum(to_usd(r["amount"], r["currency"]) for r in rows
                             if r["kind"] == kind and r["status"] == status), 2)
        ai = self._q("SELECT COALESCE(SUM(est_cost_usd),0) usd, "
                     "COALESCE(SUM(input_tokens+output_tokens),0) tok FROM costs")[0]
        rev_a, rev_e = total("revenue", "actual"), total("revenue", "expected")
        exp_ledger = total("expense", "actual")
        exp_a = round(exp_ledger + ai["usd"], 4)
        budget = float(self.store.get_setting("budget_usd", "50") or 0)
        return {
            "revenue_actual_usd": rev_a, "revenue_expected_usd": rev_e,
            "expenses_actual_usd": exp_a, "expenses_expected_usd": total("expense", "expected"),
            "ai_cost_usd": round(ai["usd"], 4), "ai_tokens": ai["tok"],
            "ai_cost_is_estimate": True,
            "net_profit_actual_usd": round(rev_a - exp_a, 2),
            "budget_usd": budget, "budget_remaining_usd": round(budget - exp_a, 2),
            "usd_per_qar": round(USD_PER_QAR, 6), "entries": rows,
            "note": "Expected amounts are forecasts, not money. AI cost is estimated "
                    "from PRICE_PER_1K_TOKENS_USD.",
        }

    # ================================================================ budget
    def usage_today(self):
        row = self._q("SELECT COALESCE(SUM(input_tokens+output_tokens),0) tok, "
                      "COALESCE(SUM(est_cost_usd),0) usd FROM costs WHERE created_at>=?",
                      (qatar_day_start_utc(),))[0]
        return {"tokens": row["tok"], "usd": round(row["usd"], 4)}

    def _check_budget(self):
        u = self.usage_today()
        tok_cap = int(self.store.get_setting("daily_token_cap", "150000") or 0)
        usd_cap = float(self.store.get_setting("daily_usd_cap", "0") or 0)
        if tok_cap and u["tokens"] >= tok_cap:
            raise BudgetExceeded(f"daily token cap reached ({u['tokens']}/{tok_cap})")
        if usd_cap and u["usd"] >= usd_cap:
            raise BudgetExceeded(f"daily USD cap reached (${u['usd']}/${usd_cap})")
        if self.finance()["budget_remaining_usd"] <= 0:
            raise BudgetExceeded("total budget used up; raise it in Settings to continue")

    # ======================================================== emergency stop
    def halted(self):
        return self.store.get_setting("halted", "0") == "1"

    def emergency_stop(self):
        self.store.set_setting("halted", "1")
        self.store.set_setting("autopilot", "0")
        self.store.audit("EMERGENCY_STOP", "all operations halted by owner")
        return self.status()

    def release(self):
        self.store.set_setting("halted", "0")
        self.store.audit("emergency_released", "autopilot stays off until switched on")
        return self.status()

    # ================================================================ cycles
    def list_cycles(self, limit=50):
        return self._q("SELECT c.*, g.title goal_title FROM cycles c LEFT JOIN goals g "
                       "ON g.id=c.goal_id ORDER BY c.id DESC LIMIT ?", (limit,))

    def _step(self, cycle, goal, step_no, agent, mode, title, prompt, expect, provider):
        if self.halted():
            raise Halted("emergency stop")
        self._check_budget()
        t = self.store.create_task(title[:200], agent, mode, prompt)
        self._x("UPDATE tasks SET goal_id=?, cycle_id=?, step=? WHERE id=?",
                (goal["id"], cycle, step_no, t["id"]))
        done = self.store.run_task(t["id"], provider=provider, expect=expect)
        if done["status"] != "done":
            raise RuntimeError(f"step {step_no} failed: {done.get('result')}")
        if find_secrets(done["result"] or ""):
            clean = redact(done["result"])
            self._x("UPDATE tasks SET result=? WHERE id=?", (clean, done["id"]))
            self.store.audit("security_redacted", f"task #{done['id']}")
            done["result"] = clean
        return done

    def _final_decisions_text(self, goal_id):
        ds = self._q("SELECT * FROM decisions WHERE goal_id=? AND status='final' "
                     "ORDER BY id DESC LIMIT 12", (goal_id,))
        return "\n".join(f"- FINAL #{d['id']}: {d['question']} -> {d['choice']} "
                         f"(revisit only if: {d['revisit_if'] or 'n/a'})" for d in ds) or "(none yet)"

    def _lessons_text(self, goal_id):
        ls = self._q("SELECT text FROM lessons WHERE goal_id=? ORDER BY id DESC LIMIT 5",
                     (goal_id,))
        return "\n".join(f"- {x['text']}" for x in ls) or "(none yet)"

    def _available_workers(self):
        return [a for a in WORKER_AGENTS if self.agent_enabled(a)]

    def _plan(self, cycle, goal, provider):
        last = self._q("SELECT summary FROM cycles WHERE goal_id=? AND status='done' "
                       "ORDER BY id DESC LIMIT 1", (goal["id"],))
        workers = self._available_workers()
        roles = {r["id"]: r["role"] for r in self._q("SELECT id, role FROM agents")}
        prompt = (
            f"GOAL #{goal['id']} (priority {goal['priority']}/5): {goal['title']}\n"
            f"Owner agent: {goal['agent_id']}. Deadline: {goal['deadline'] or 'none set'}\n"
            f"Notes: {goal['notes'] or '-'}\nToday (Qatar): {qatar_today()}\n"
            f"Decision log:\n{self._final_decisions_text(goal['id'])}\n"
            f"Lessons learned:\n{self._lessons_text(goal['id'])}\n"
            f"Last cycle: {last[0]['summary'] if last else '(first cycle)'}\n\n"
            "Available employees:\n" +
            "\n".join(f"- {w}: {roles.get(w, '')}" for w in workers) +
            f"\n\nPlan THIS cycle: 2-{MAX_STEPS - 1} steps that move the goal forward today. "
            "Include exactly one strategist step, and end with one executor step that "
            "ships a deliverable. QA review is added automatically.\n"
            'Reply ONLY with JSON: {"steps":[{"agent":"research","mode":"CONSULT",'
            '"title":"...","prompt":"..."}]}')
        done = self._step(cycle, goal, 0, PLANNER, "CONSULT",
                          f"Plan cycle for goal #{goal['id']}", prompt, "plan", provider)
        steps = self._validate_plan(extract_json(done["result"]), goal, workers)
        self._x("UPDATE cycles SET plan=? WHERE id=?",
                (json.dumps(steps, ensure_ascii=False), cycle))
        return steps

    def _validate_plan(self, data, goal, workers=None):
        workers = workers or list(WORKER_AGENTS)
        raw = data.get("steps") if isinstance(data, dict) else data
        steps = []
        for s in raw if isinstance(raw, list) else []:
            if not isinstance(s, dict) or s.get("agent") not in workers:
                continue
            mode = s.get("mode") if s.get("mode") in ("CONSULT", "REVIEW", "IMPROVE", "EXECUTE") else "EXECUTE"
            steps.append({"agent": s["agent"], "mode": mode,
                          "title": str(s.get("title") or s["agent"])[:200],
                          "prompt": str(s.get("prompt") or goal["title"])[:3000]})
        steps = steps[:MAX_STEPS]
        if not steps:  # unusable plan: fall back to the core loop, never stall
            owner = goal["agent_id"] if goal["agent_id"] in EXECUTORS and goal["agent_id"] in workers else \
                next((w for w in workers if w in EXECUTORS), None)
            steps = [s for s in [
                {"agent": "research", "mode": "CONSULT", "title": "Research what blocks progress",
                 "prompt": f"Find the facts needed for the next move on: {goal['title']}"},
                {"agent": "strategist", "mode": "CONSULT", "title": "Make the call",
                 "prompt": "Decide the single most important next move."},
                owner and {"agent": owner, "mode": "EXECUTE", "title": "Ship today's deliverable",
                           "prompt": "Produce today's deliverable for the decision above."},
            ] if s and s["agent"] in workers]
        if "strategist" in workers and not any(s["agent"] == "strategist" for s in steps):
            steps.insert(max(0, len(steps) - 1), {
                "agent": "strategist", "mode": "CONSULT", "title": "Make the call",
                "prompt": "Decide the single most important next move."})
            steps = steps[:MAX_STEPS + 1]
        return steps

    def _qa(self, cycle, goal, step_no, step, out, provider):
        if not self.agent_enabled("qa"):
            return "skipped", []
        r = self._step(cycle, goal, step_no, "qa", "REVIEW", f"QA: {step['title']}"[:200],
                       f"Task given to the {step['agent']} employee:\n{step['prompt']}\n\n"
                       f"Their deliverable:\n{out[:4000]}\n\n"
                       "Check: is it complete, correct, actually usable, honest about "
                       "unverified facts ([VERIFY]), within Qatari law/halal/platform rules, "
                       "and free of impersonation? Reply ONLY with JSON: "
                       '{"pass": true|false, "issues": ["specific fix needed", ...]}',
                       "qa", provider)
        verdict = extract_json(r["result"])
        if not isinstance(verdict, dict) or verdict.get("pass") is None:
            return "unreviewed", []
        issues = [str(i)[:300] for i in (verdict.get("issues") or [])][:8]
        return ("pass" if verdict.get("pass") is True else "fail"), issues

    def run_cycle(self, goal_id, trigger="manual"):
        """plan → research → decide → execute → QA (one redo) → summarise. Blocking."""
        goal = self.get_goal(goal_id)
        if self.halted():
            raise RuntimeError("emergency stop is on")
        if not self._cycle_lock.acquire(blocking=False):
            raise RuntimeError("another cycle is already running")
        cycle = self._x("INSERT INTO cycles(goal_id,status,trigger,started_at) VALUES (?,?,?,?)",
                        (goal_id, "running", trigger, now_iso()))
        self.store.audit("cycle_started", f"#{cycle} goal #{goal_id} ({trigger})")
        eco = self.store.get_setting("eco", "1") == "1"
        clip = 900 if eco else 2500
        try:
            provider = self.provider_factory(eco)
            steps = self._plan(cycle, goal, provider)
            work, n, actions_this_cycle = [], 0, 0
            for s in steps:
                n += 1
                ctx = "\n\n".join(f"[{w['agent']}: {w['title']}]\n{w['out'][:clip]}" for w in work)
                prompt = (f"{s['prompt']}\n\nGOAL: {goal['title']}\n"
                          f"Decision log:\n{self._final_decisions_text(goal_id)}\n"
                          f"Work so far this cycle:\n{ctx or '(you are first)'}")
                expect = None
                if s["agent"] == "strategist":
                    expect = "decision"
                    prompt += ('\n\nCompare the options on evidence, cost and risk, then make '
                               'the call. Reply ONLY with JSON: {"question":"...",'
                               '"choice":"...","reasoning":"...","confidence":0.0-1.0,'
                               '"revisit_if":"the concrete event that would reopen this"}')
                elif s["agent"] in EXECUTORS:
                    allowed = self.permissions()["agent_permissions"].get(s["agent"], [])
                    prompt += ("\n\nProduce the deliverable itself. "
                               + (f"If it needs a real-world action you may propose "
                                  f"({', '.join(allowed)}), list each at the very end as:\n"
                                  '```actions\n[{"type":"send","target":"who/where",'
                                  '"content":"exact text","amount":null,"currency":null}]\n```'
                                  if allowed else "You have no real-world action permissions."))
                done = self._step(cycle, goal, n, s["agent"], s["mode"], s["title"],
                                  prompt, expect, provider)
                out = done["result"] or ""
                qa_status = None
                if s["agent"] in EXECUTORS:
                    n += 1
                    qa_status, issues = self._qa(cycle, goal, n, s, out, provider)
                    if qa_status == "fail":
                        n += 1
                        redo = self._step(cycle, goal, n, s["agent"], "IMPROVE",
                                          f"Redo: {s['title']}"[:200],
                                          prompt + "\n\nQA sent your first version back. "
                                          "Fix every issue:\n- " + "\n- ".join(issues) +
                                          f"\n\nFirst version:\n{out[:clip * 2]}", None, provider)
                        out = redo["result"] or ""
                        self._x("UPDATE tasks SET qa_status='redone' WHERE id=?", (done["id"],))
                        done = redo
                        n += 1
                        q2, _ = self._qa(cycle, goal, n, s, out, provider)
                        qa_status = {"pass": "redo_pass", "fail": "redo_fail"}.get(q2, q2)
                    self._x("UPDATE tasks SET qa_status=? WHERE id=?", (qa_status, done["id"]))
                if expect == "decision":
                    self._record_decision(goal_id, cycle, out)
                if qa_status in ("pass", "redo_pass", "skipped"):
                    for a in extract_actions(out):
                        self._record_action(goal_id, cycle, done["id"], s["agent"], a,
                                            actions_this_cycle)
                        actions_this_cycle += 1
                elif qa_status and extract_actions(out):
                    self.store.audit("qa_held_actions",
                                     f"task #{done['id']}: QA {qa_status}, actions not delivered")
                work.append({"agent": s["agent"], "title": s["title"], "out": out,
                             "qa": qa_status})
            n += 1
            summary_task = self._step(
                cycle, goal, n, PLANNER, "REVIEW", "Close the cycle",
                "Summarise this cycle for the owner in at most 5 lines: what shipped "
                "(and its QA result), the decision made, blockers. Then one line starting "
                "with 'LESSON:' (what to do differently next time, or 'none') and a final "
                "line starting with 'NEXT:' naming the single next step.\n\n" +
                "\n\n".join(f"[{w['agent']}: {w['title']} | QA: {w['qa'] or 'n/a'}]\n"
                            f"{w['out'][:clip]}" for w in work),
                "summary", provider)
            summary = summary_task["result"] or ""
            nxt = _line_after(summary, "NEXT")
            lesson = _line_after(summary, "LESSON")
            if lesson and lesson.lower().strip(". ") not in ("none", "n/a", "لا يوجد"):
                self._x("INSERT INTO lessons(goal_id,cycle_id,text,created_at) VALUES (?,?,?,?)",
                        (goal_id, cycle, lesson[:500], now_iso()))
            self._x("UPDATE cycles SET status='done', summary=?, finished_at=? WHERE id=?",
                    (summary, now_iso(), cycle))
            self._x("UPDATE goals SET last_cycle_at=?, next_step=COALESCE(?, next_step), "
                    "updated_at=? WHERE id=?", (now_iso(), nxt, now_iso(), goal_id))
            self.store.audit("cycle_done", f"#{cycle} goal #{goal_id}")
        except Halted:
            self._x("UPDATE cycles SET status='halted', summary='Emergency stop', "
                    "finished_at=? WHERE id=?", (now_iso(), cycle))
            self.store.audit("cycle_halted", f"#{cycle}")
        except BudgetExceeded as exc:
            self._x("UPDATE cycles SET status='budget_stop', summary=?, finished_at=? WHERE id=?",
                    (str(exc), now_iso(), cycle))
            self.store.audit("budget_stop", f"cycle #{cycle}: {exc}")
        except Exception as exc:
            self._x("UPDATE cycles SET status='failed', summary=?, finished_at=? WHERE id=?",
                    (str(exc)[:1000], now_iso(), cycle))
            self._x("UPDATE goals SET last_cycle_at=? WHERE id=?", (now_iso(), goal_id))
            self.store.audit("cycle_failed", f"#{cycle}: {exc}")
        finally:
            self._cycle_lock.release()
        return self._q("SELECT * FROM cycles WHERE id=?", (cycle,))[0]

    def run_cycle_async(self, goal_id, trigger="manual"):
        self.get_goal(goal_id)
        if self.halted():
            raise RuntimeError("emergency stop is on")
        if self._cycle_lock.locked():
            raise RuntimeError("another cycle is already running")
        threading.Thread(target=self._safe_cycle, args=(goal_id, trigger), daemon=True).start()

    def _safe_cycle(self, goal_id, trigger):
        try:
            self.run_cycle(goal_id, trigger)
        except RuntimeError:
            pass

    def _record_decision(self, goal_id, cycle, text):
        d = extract_json(text)
        if not isinstance(d, dict):
            d = {"question": "Next move", "choice": text.strip()[:500],
                 "reasoning": "(model did not return JSON; raw answer kept)"}
        try:
            conf = max(0.0, min(1.0, float(d.get("confidence", 0.7))))
        except (TypeError, ValueError):
            conf = 0.7
        did = self._x("INSERT INTO decisions(goal_id,cycle_id,question,choice,reasoning,"
                      "confidence,revisit_if,status,created_at) VALUES (?,?,?,?,?,?,?,'final',?)",
                      (goal_id, cycle, str(d.get("question", ""))[:500],
                       str(d.get("choice", ""))[:1000], str(d.get("reasoning", ""))[:2000],
                       conf, str(d.get("revisit_if", ""))[:500], now_iso()))
        self.store.audit("decision_made", f"#{did} goal #{goal_id}: {str(d.get('choice', ''))[:120]}")
        return did

    # ======================================================== notifications
    def notifications(self):
        items = []
        pend = self._q("SELECT COUNT(*) n FROM actions WHERE status='pending'")[0]["n"]
        gated = self._q("SELECT COUNT(*) n FROM tasks WHERE status='queued' "
                        "AND requires_approval=1")[0]["n"]
        if pend + gated:
            items.append({"level": "action", "key": "approvals", "count": pend + gated})
        if self.halted():
            items.append({"level": "critical", "key": "halted"})
        f = self.finance()
        if f["budget_usd"] and f["budget_remaining_usd"] <= 0.2 * f["budget_usd"]:
            items.append({"level": "warning", "key": "budget_low",
                          "detail": f"${f['budget_remaining_usd']} / ${f['budget_usd']}"})
        important = ("security_block", "security_redacted", "budget_stop", "budget_block",
                     "cycle_failed", "action_failed", "qa_held_actions", "EMERGENCY_STOP",
                     "autopilot_error")
        marks = ",".join("?" * len(important))
        for a in self._q(f"SELECT * FROM audit WHERE event IN ({marks}) "
                         f"ORDER BY id DESC LIMIT 15", important):
            items.append({"level": "warning", "key": a["event"], "detail": a["detail"],
                          "at": a["created_at"]})
        return items

    # ============================================================= overview
    def overview(self):
        f = self.finance()
        agents = self.agent_stats()
        return {
            "revenue_actual_usd": f["revenue_actual_usd"],
            "revenue_expected_usd": f["revenue_expected_usd"],
            "expenses_actual_usd": f["expenses_actual_usd"],
            "net_profit_actual_usd": f["net_profit_actual_usd"],
            "budget_usd": f["budget_usd"], "budget_remaining_usd": f["budget_remaining_usd"],
            "agents_active": sum(1 for a in agents if a["enabled"]),
            "agents_total": len(agents),
            "projects_active": self._q("SELECT COUNT(*) n FROM goals WHERE status='active'")[0]["n"],
            "tasks_done": self._q("SELECT COUNT(*) n FROM tasks WHERE status='done'")[0]["n"],
            "approvals_pending": self._q("SELECT COUNT(*) n FROM actions WHERE status='pending'")[0]["n"],
            "halted": self.halted(),
        }

    # ========================================================= memory export
    def export_all(self):
        return {"exported_at": now_iso(), "memory": self.store.list_memory(),
                "goals": self.list_goals(), "decisions": self.list_decisions(limit=10000),
                "lessons": self.list_lessons(limit=10000), "ledger": self.finance()["entries"],
                "permissions": self.permissions(),
                "agent_performance": [{k: a[k] for k in ("id", "name", "done", "failed",
                                       "qa_reviewed", "qa_passed", "tokens", "cost_usd",
                                       "revenue_usd")} for a in self.agent_stats()]}

    # ============================================================= autopilot
    def pick_goal(self):
        interval = int(self.store.get_setting("interval_min", "60") or 60)
        cutoff = (datetime.now(timezone.utc) - timedelta(minutes=interval)).isoformat(timespec="seconds")
        rows = self._q("SELECT * FROM goals WHERE status='active' AND "
                       "(last_cycle_at IS NULL OR last_cycle_at < ?) "
                       "ORDER BY priority DESC, COALESCE(last_cycle_at,'') ASC, id LIMIT 1",
                       (cutoff,))
        return rows[0] if rows else None

    def tick(self):
        """One autopilot heartbeat. Returns what it did (for tests/logs)."""
        if self.halted():
            return "halted"
        if self.store.get_setting("autopilot", "0") != "1":
            return "off"
        try:
            self._check_budget()
        except BudgetExceeded:
            return "budget"
        if self._cycle_lock.locked():
            return "busy"
        hour = int(self.store.get_setting("digest_hour", "21") or 21)
        if (datetime.now(QATAR).hour >= hour and
                self.store.get_setting("last_digest", "") != qatar_today()):
            self.write_digest()
            return "digest"
        goal = self.pick_goal()
        if not goal:
            return "idle"
        self.run_cycle(goal["id"], trigger="autopilot")
        return f"cycle:{goal['id']}"

    def write_digest(self):
        start = qatar_day_start_utc()
        cycles = self._q("SELECT c.status, c.summary, g.title FROM cycles c JOIN goals g "
                         "ON g.id=c.goal_id WHERE c.started_at>=?", (start,))
        decs = self._q("SELECT question, choice FROM decisions WHERE created_at>=?", (start,))
        acts = self._q("SELECT type, target, status FROM actions WHERE created_at>=?", (start,))
        pending = self._q("SELECT type, target FROM actions WHERE status='pending'")
        lessons = self._q("SELECT text FROM lessons WHERE created_at>=?", (start,))
        running = [g["title"] for g in self._q(
            "SELECT title FROM goals WHERE status='active' ORDER BY priority DESC LIMIT 5")]
        f = self.finance()
        money = {k: f[k] for k in ("revenue_actual_usd", "revenue_expected_usd",
                                   "expenses_actual_usd", "net_profit_actual_usd",
                                   "budget_remaining_usd")}
        self.store.set_setting("last_digest", qatar_today())
        body = (
            "Write the owner's daily report (max 15 lines), with exactly these headings: "
            "1) Done today 2) Working on now 3) Actual revenue 4) Expenses 5) Problems solved "
            "6) New opportunities 7) Decisions made 8) Next plan 9) Needs your approval. "
            "Use ONLY the data below; actual and expected money must be labelled.\n\n"
            f"MONEY (USD, from ledger + AI cost log): {json.dumps(money)}\n"
            f"CYCLES: {json.dumps(cycles, ensure_ascii=False)[:6000]}\n"
            f"ACTIVE GOALS: {json.dumps(running, ensure_ascii=False)}\n"
            f"DECISIONS: {json.dumps(decs, ensure_ascii=False)[:3000]}\n"
            f"LESSONS: {json.dumps(lessons, ensure_ascii=False)[:1500]}\n"
            f"ACTIONS TODAY: {json.dumps(acts, ensure_ascii=False)[:2000]}\n"
            f"WAITING FOR APPROVAL: {json.dumps(pending, ensure_ascii=False)[:2000]}")
        t = self.store.create_task(f"Daily report {qatar_today()}", PLANNER, "REVIEW", body)
        try:
            self._check_budget()
            return self.store.run_task(
                t["id"], provider=self.provider_factory(self.store.get_setting("eco", "1") == "1"),
                expect="summary")
        except BudgetExceeded as exc:
            self.store.audit("budget_stop", f"digest: {exc}")
            return t

    def latest_report(self):
        r = self._q("SELECT * FROM tasks WHERE title LIKE 'Daily report %' AND agent_id=? "
                    "ORDER BY id DESC LIMIT 1", (PLANNER,))
        return r[0] if r else None

    def start(self, poll_seconds=60):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()

        def loop():
            while not self._stop.is_set():
                try:
                    self.tick()
                except Exception as exc:  # the loop must survive anything
                    self.store.audit("autopilot_error", str(exc)[:500])
                self._stop.wait(poll_seconds)

        self._thread = threading.Thread(target=loop, daemon=True, name="autopilot")
        self._thread.start()

    def stop(self):
        self._stop.set()

    def status(self):
        g = self.store.get_setting
        return {"autopilot": g("autopilot", "0") == "1", "halted": self.halted(),
                "interval_min": int(g("interval_min", "60") or 60),
                "daily_token_cap": int(g("daily_token_cap", "150000") or 0),
                "daily_usd_cap": float(g("daily_usd_cap", "0") or 0),
                "budget_usd": float(g("budget_usd", "50") or 0),
                "digest_hour": int(g("digest_hour", "21") or 21),
                "cycle_running": self._cycle_lock.locked(),
                "usage_today": self.usage_today(),
                "next_goal": (self.pick_goal() or {}).get("title")}

    def configure(self, body):
        if "autopilot" in body:
            if body["autopilot"] and self.halted():
                raise ValueError("release the emergency stop first")
            self.store.set_setting("autopilot", "1" if body["autopilot"] else "0")
        for key, cast, lo, hi in (("interval_min", int, 5, 1440),
                                  ("daily_token_cap", int, 0, 10_000_000),
                                  ("daily_usd_cap", float, 0, 1000),
                                  ("budget_usd", float, 0, 100000),
                                  ("digest_hour", int, 0, 23)):
            if key in body:
                v = cast(body[key])
                if not lo <= v <= hi:
                    raise ValueError(f"{key} must be between {lo} and {hi}")
                self.store.set_setting(key, v)
        return self.status()
