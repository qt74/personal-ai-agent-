#!/usr/bin/env python3
"""Personal AI OS — v0.3 (Best-Self Engine: a 12-employee digital company)

Private, single-user AI company dashboard. Python standard library only.
Agents, tasks with approval gates, editable memory, cost + audit logs,
plus the autonomous goal engine in engine.py (goals, cycles, decision log,
outbox, autopilot).

Run:  python3 app.py            (http://127.0.0.1:8787)
Env:  PORT, HOST, DB_PATH, APP_TOKEN,
      ANTHROPIC_API_KEY / ANTHROPIC_MODEL,
      OPENAI_API_KEY / OPENAI_MODEL,
      PRICE_PER_1K_TOKENS_USD (optional cost estimate rate)

With no API key set the provider is "demo": it returns a clearly labelled
planning template and never pretends real model work happened.
API keys are read from the environment only — never stored in the DB.
"""
import json
import os
import sqlite3
import urllib.request
import urllib.error
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from engine import DOCTRINE, Engine

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
MODES = ("CONSULT", "REVIEW", "IMPROVE", "EXECUTE")

AGENTS = [
    ("chief", "AI CEO", "المدير التنفيذي",
     "Understands the owner's goals and priorities, plans and assigns the work, reviews "
     "results, makes authorised operational decisions and gives the owner one clear summary."),
    ("research", "Research", "البحث",
     "Researches markets, competitors, opportunities, tools and technologies; verifies "
     "facts and flags anything unverified."),
    ("strategist", "Strategy", "الاستراتيجية",
     "Analyses opportunities, compares solutions, costs and risks, and picks the best "
     "evidence-based option with one revisit trigger. Never reopens final decisions."),
    ("ops", "Execution", "التنفيذ",
     "Turns plans into concrete tasks, executes authorised work, follows up on projects, "
     "fixes problems and delivers final results."),
    ("developer", "Developer", "البرمجة والتطوير",
     "Builds websites, apps and systems, connects tools and services, writes and tests code "
     "and fixes bugs."),
    ("marketing", "Marketing & Content", "التسويق والمحتوى",
     "Writes marketing content, prepares image/video briefs and ad campaigns, studies "
     "competitors and analyses content performance."),
    ("finance", "Finance", "المالية",
     "Tracks revenue and expenses, profit and loss, the budget and the cost of each employee "
     "and project; separates actual from expected money; prevents overspending."),
    ("assistant", "Personal Assistant", "المساعد الشخصي",
     "Plans the day and appointments, summarises email and drafts replies, follows study and "
     "projects, and protects time for sport, rest and personal commitments."),
    ("academic", "Academic", "الأكاديمي",
     "University study, exams, assignments and the AeroScan graduation project."),
    ("business", "Business", "الأعمال",
     "Elegant Baby Qatar and other business operations, suppliers and sales."),
    ("qa", "Quality Control", "مراقبة الجودة",
     "Reviews every deliverable, catches errors, sends incomplete work back once and blocks "
     "delivery of results that still fail."),
    ("security", "Cybersecurity", "الأمن السيبراني",
     "Protects data and API keys, enforces each employee's permissions, watches for abnormal "
     "activity and blocks unauthorised actions (rule-based guard, not a model)."),
]


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Store:
    """SQLite-backed storage. One connection per call keeps it thread-safe."""

    def __init__(self, db_path):
        self.db_path = str(db_path)
        self._init()

    def _conn(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init(self):
        with self._conn() as c:
            c.executescript("""
            CREATE TABLE IF NOT EXISTS agents(
              id TEXT PRIMARY KEY, name TEXT, name_ar TEXT, role TEXT);
            CREATE TABLE IF NOT EXISTS tasks(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              title TEXT NOT NULL, agent_id TEXT NOT NULL, mode TEXT NOT NULL,
              prompt TEXT NOT NULL, requires_approval INTEGER NOT NULL DEFAULT 0,
              status TEXT NOT NULL DEFAULT 'queued',  -- queued|approved|rejected|running|done|failed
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
            """)
            c.executemany("INSERT INTO agents(id,name,name_ar,role) VALUES (?,?,?,?) "
                          "ON CONFLICT(id) DO UPDATE SET name=excluded.name, "
                          "name_ar=excluded.name_ar, role=excluded.role", AGENTS)
            c.execute("INSERT OR IGNORE INTO settings VALUES ('eco','1')")

    # -- audit -------------------------------------------------------------
    def audit(self, event, detail=""):
        with self._conn() as c:
            c.execute("INSERT INTO audit(event,detail,created_at) VALUES (?,?,?)",
                      (event, detail, now()))

    def list_audit(self, limit=100):
        with self._conn() as c:
            return [dict(r) for r in c.execute(
                "SELECT * FROM audit ORDER BY id DESC LIMIT ?", (limit,))]

    # -- settings ----------------------------------------------------------
    def get_setting(self, key, default=None):
        with self._conn() as c:
            row = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
            return row["value"] if row else default

    def set_setting(self, key, value):
        with self._conn() as c:
            c.execute("INSERT INTO settings VALUES (?,?) "
                      "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                      (key, str(value)))
        self.audit("setting_changed", f"{key}={value}")

    # -- agents (status derived from real task state, never simulated) -----
    def list_agents(self):
        with self._conn() as c:
            order = {a[0]: i for i, a in enumerate(AGENTS)}
            agents = sorted([dict(r) for r in c.execute("SELECT * FROM agents")],
                            key=lambda a: order.get(a["id"], 99))
            for a in agents:
                counts = {r["status"]: r["n"] for r in c.execute(
                    "SELECT status, COUNT(*) AS n FROM tasks WHERE agent_id=? GROUP BY status",
                    (a["id"],))}
                a["task_counts"] = counts
                gated = c.execute(
                    "SELECT COUNT(*) FROM tasks WHERE agent_id=? AND status='queued' "
                    "AND requires_approval=1", (a["id"],)).fetchone()[0]
                a["status"] = ("working" if counts.get("running") else
                               "waiting_approval" if gated else "idle")
            return agents

    # -- tasks -------------------------------------------------------------
    def create_task(self, title, agent_id, mode, prompt, requires_approval=False):
        if mode not in MODES:
            raise ValueError(f"mode must be one of {MODES}")
        with self._conn() as c:
            if not c.execute("SELECT 1 FROM agents WHERE id=?", (agent_id,)).fetchone():
                raise ValueError(f"unknown agent: {agent_id}")
            cur = c.execute(
                "INSERT INTO tasks(title,agent_id,mode,prompt,requires_approval,"
                "status,created_at,updated_at) VALUES (?,?,?,?,?,'queued',?,?)",
                (title, agent_id, mode, prompt, 1 if requires_approval else 0, now(), now()))
            task_id = cur.lastrowid
        self.audit("task_created", f"#{task_id} [{agent_id}/{mode}] {title}"
                   + (" (approval required)" if requires_approval else ""))
        return self.get_task(task_id)

    def get_task(self, task_id):
        with self._conn() as c:
            row = c.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
            return dict(row) if row else None

    def list_tasks(self, limit=100):
        with self._conn() as c:
            return [dict(r) for r in c.execute(
                "SELECT * FROM tasks ORDER BY id DESC LIMIT ?", (limit,))]

    def _set_status(self, task_id, status, **fields):
        sets = ", ".join([f"{k}=?" for k in fields] + ["status=?", "updated_at=?"])
        with self._conn() as c:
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

    def run_task(self, task_id, provider=None, expect=None):
        task = self.get_task(task_id)
        if not task:
            raise KeyError(task_id)
        if task["requires_approval"] and task["status"] != "approved":
            raise PermissionError(
                "task requires CEO approval before it can run")
        if task["status"] in ("running", "done", "rejected"):
            raise ValueError(f"cannot run task in status {task['status']}")
        provider = provider or make_provider(eco=self.get_setting("eco", "1") == "1")
        memory = self.list_memory()
        with self._conn() as c:
            agent = c.execute("SELECT role FROM agents WHERE id=?",
                              (task["agent_id"],)).fetchone()
        task["_role"] = agent["role"] if agent else ""
        task["_expect"] = expect  # plan | decision | summary | None (engine hints)
        self._set_status(task_id, "running")
        self.audit("task_run_started", f"#{task_id} via {provider.name}")
        try:
            result = provider.run(task, memory)
        except Exception as exc:  # provider/network failure: record, don't crash
            self._set_status(task_id, "failed", result=f"Error: {exc}")
            self.audit("task_failed", f"#{task_id}: {exc}")
            return self.get_task(task_id)
        rate = float(os.environ.get("PRICE_PER_1K_TOKENS_USD", "0") or 0)
        est = round((result["input_tokens"] + result["output_tokens"]) / 1000 * rate, 6)
        with self._conn() as c:
            c.execute("INSERT INTO costs(task_id,provider,model,input_tokens,"
                      "output_tokens,est_cost_usd,created_at) VALUES (?,?,?,?,?,?,?)",
                      (task_id, provider.name, result["model"],
                       result["input_tokens"], result["output_tokens"], est, now()))
        self._set_status(task_id, "done", result=result["text"], provider=provider.name)
        self.audit("task_done", f"#{task_id} via {provider.name}/{result['model']} "
                   f"tokens={result['input_tokens']}+{result['output_tokens']} est=${est}")
        return self.get_task(task_id)

    # -- memory ------------------------------------------------------------
    def list_memory(self):
        with self._conn() as c:
            return [dict(r) for r in c.execute("SELECT * FROM memory ORDER BY key")]

    def upsert_memory(self, key, value):
        with self._conn() as c:
            c.execute("INSERT INTO memory(key,value,created_at,updated_at) VALUES (?,?,?,?) "
                      "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                      (key, value, now(), now()))
        self.audit("memory_saved", key)
        return [m for m in self.list_memory() if m["key"] == key][0]

    def delete_memory(self, memory_id):
        with self._conn() as c:
            cur = c.execute("DELETE FROM memory WHERE id=?", (memory_id,))
            deleted = cur.rowcount
        if deleted:
            self.audit("memory_deleted", str(memory_id))
        return bool(deleted)

    # -- costs -------------------------------------------------------------
    def cost_summary(self):
        with self._conn() as c:
            rows = [dict(r) for r in c.execute(
                "SELECT * FROM costs ORDER BY id DESC LIMIT 100")]
            total = c.execute(
                "SELECT COALESCE(SUM(est_cost_usd),0) t, "
                "COALESCE(SUM(input_tokens+output_tokens),0) tok FROM costs").fetchone()
            return {"total_est_usd": total["t"], "total_tokens": total["tok"],
                    "entries": rows}


# --------------------------------------------------------------------------
# Providers
# --------------------------------------------------------------------------
def _estimate_tokens(text):
    return max(1, len(text) // 4)


def _system_prompt(task, memory):
    mem = "\n".join(f"- {m['key']}: {m['value']}" for m in memory) or "(empty)"
    return (f"{DOCTRINE}\n\n"
            f"You are the {task['agent_id']} agent in Abdelrahman's Personal AI OS. "
            f"Your job: {task.get('_role', '')}\nMode: {task['mode']}. Be concise.\n"
            f"Saved memory:\n{mem}")


class DemoProvider:
    """No API key configured. Clearly labelled; does not fake model work."""
    name = "demo"
    model = "demo-template"

    def run(self, task, memory):
        expect = task.get("_expect")
        tag = "[DEMO MODE — no model API key configured, so no AI ran.]"
        if expect == "plan":
            text = tag + "\n" + json.dumps({"steps": [
                {"agent": "research", "mode": "CONSULT", "title": "[DEMO] Research",
                 "prompt": "Find the facts for the next move."},
                {"agent": "strategist", "mode": "CONSULT", "title": "[DEMO] Decide",
                 "prompt": "Make the call."},
                {"agent": "ops", "mode": "EXECUTE", "title": "[DEMO] Ship",
                 "prompt": "Produce the deliverable."}]})
        elif expect == "decision":
            text = tag + "\n" + json.dumps({
                "question": "[DEMO] Next move", "choice": "[DEMO] No decision: no model ran",
                "reasoning": "Set ANTHROPIC_API_KEY to get real decisions.",
                "confidence": 0, "revisit_if": "an API key is configured"})
        elif expect == "qa":
            text = tag + "\n" + json.dumps({"pass": None, "issues": ["[DEMO] no review ran"]})
        elif expect == "summary":
            text = tag + "\nDemo cycle finished; nothing real was produced.\nLESSON: none\nNEXT: add an API key."
        else:
            text = None
        if text is not None:
            return {"text": text, "model": self.model,
                    "input_tokens": _estimate_tokens(task["prompt"]),
                    "output_tokens": _estimate_tokens(text)}
        text = (
            "[DEMO MODE — no model API key configured, so no AI ran.]\n\n"
            f"Task: {task['title']}\nAgent: {task['agent_id']}  Mode: {task['mode']}\n"
            f"Prompt: {task['prompt'].splitlines()[0][:300] if task['prompt'] else ''}\n\n"
            "Plan template:\n1. Clarify the goal and constraints.\n"
            "2. Gather evidence / inputs.\n3. Draft the deliverable.\n"
            "4. CEO review before anything is sent, spent or published.\n\n"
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
def make_handler(store, engine=None):
    engine = engine or Engine(store, lambda eco: make_provider(eco=eco))
    app_token = os.environ.get("APP_TOKEN", "")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):  # keep console quiet
            pass

        def _send(self, code, body, content_type="application/json"):
            data = body if isinstance(body, bytes) else (
                json.dumps(body, ensure_ascii=False).encode()
                if content_type == "application/json" else body.encode())
            self.send_response(code)
            binary = content_type.startswith("image/")
            self.send_header("Content-Type", content_type + ("" if binary else "; charset=utf-8"))
            self.send_header("Content-Length", str(len(data)))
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

        def do_GET(self):
            path = urlparse(self.path).path
            if path.startswith("/api/"):
                if not self._authorized():
                    return self._send(401, {"error": "unauthorized"})
                routes = {
                    "/api/health": lambda: {"ok": True, "version": "0.3.0",
                                            "provider": make_provider().name,
                                            "eco": store.get_setting("eco", "1") == "1"},
                    "/api/agents": engine.agent_stats,
                    "/api/tasks": store.list_tasks,
                    "/api/memory": store.list_memory,
                    "/api/costs": store.cost_summary,
                    "/api/audit": store.list_audit,
                    "/api/goals": engine.list_goals,
                    "/api/decisions": engine.list_decisions,
                    "/api/actions": engine.list_actions,
                    "/api/cycles": engine.list_cycles,
                    "/api/autopilot": engine.status,
                    "/api/overview": engine.overview,
                    "/api/finance": engine.finance,
                    "/api/permissions": engine.permissions,
                    "/api/notifications": engine.notifications,
                    "/api/lessons": engine.list_lessons,
                    "/api/memory/export": engine.export_all,
                    "/api/report": lambda: engine.latest_report() or {},
                }
                if path in routes:
                    return self._send(200, routes[path]())
                return self._send(404, {"error": "not found"})
            # static files
            name = "index.html" if path in ("/", "") else path.lstrip("/")
            file = (STATIC / name).resolve()
            if STATIC.resolve() not in file.parents and file != STATIC.resolve():
                return self._send(403, {"error": "forbidden"})
            if not file.is_file():
                return self._send(404, {"error": "not found"})
            types = {".html": "text/html", ".js": "text/javascript",
                     ".css": "text/css", ".json": "application/json",
                     ".webmanifest": "application/manifest+json",
                     ".png": "image/png", ".svg": "image/svg+xml"}
            return self._send(200, file.read_bytes(),
                              types.get(file.suffix, "text/plain"))

        def do_POST(self):
            path = urlparse(self.path).path
            if not self._authorized():
                return self._send(401, {"error": "unauthorized"})
            body = self._body()
            try:
                if path == "/api/tasks":
                    task = store.create_task(
                        body["title"], body.get("agent_id", "chief"),
                        body.get("mode", "CONSULT"), body["prompt"],
                        bool(body.get("requires_approval")))
                    return self._send(201, task)
                if path == "/api/memory":
                    return self._send(201, store.upsert_memory(body["key"], body["value"]))
                if path == "/api/settings/eco":
                    store.set_setting("eco", "1" if body.get("eco") else "0")
                    return self._send(200, {"eco": bool(body.get("eco"))})
                if path == "/api/goals":
                    return self._send(201, engine.create_goal(
                        body["title"], body.get("agent_id", "ops"),
                        body.get("priority", 3), body.get("deadline") or None,
                        body.get("notes", "")))
                if path == "/api/autopilot":
                    return self._send(200, engine.configure(body))
                if path == "/api/digest":
                    return self._send(200, engine.write_digest())
                if path == "/api/emergency-stop":
                    return self._send(200, engine.emergency_stop())
                if path == "/api/release":
                    return self._send(200, engine.release())
                if path == "/api/permissions":
                    return self._send(200, engine.set_permissions(body))
                if path == "/api/ledger":
                    return self._send(201, engine.add_ledger(
                        body["kind"], body["amount"], body.get("currency", "QAR"),
                        body.get("status", "actual"), body.get("description", ""),
                        body.get("goal_id"), body.get("agent_id")))
                parts = path.strip("/").split("/")
                if len(parts) == 4 and parts[:2] == ["api", "goals"]:
                    gid, action = int(parts[2]), parts[3]
                    if action == "cycle":
                        try:
                            engine.run_cycle_async(gid)
                        except RuntimeError as exc:
                            return self._send(409, {"error": str(exc)})
                        return self._send(202, {"started": True, "goal_id": gid})
                    if action in ("pause", "resume", "done"):
                        status = {"pause": "paused", "resume": "active", "done": "done"}[action]
                        return self._send(200, engine.set_goal_status(gid, status))
                if len(parts) == 4 and parts[:2] == ["api", "agents"] and \
                        parts[3] in ("pause", "resume"):
                    return self._send(200, engine.set_agent_enabled(parts[2], parts[3] == "resume"))
                if len(parts) == 4 and parts[:2] == ["api", "actions"]:
                    aid, action = int(parts[2]), parts[3]
                    if action in ("approve", "reject"):
                        return self._send(200, engine.decide_action(aid, action == "approve"))
                if len(parts) == 4 and parts[:2] == ["api", "decisions"] and parts[3] == "reverse":
                    return self._send(200, engine.reverse_decision(int(parts[2]), body.get("reason", "")))
                if len(parts) == 4 and parts[:2] == ["api", "tasks"]:
                    task_id, action = int(parts[2]), parts[3]
                    if action == "approve":
                        return self._send(200, store.approve_task(task_id))
                    if action == "reject":
                        return self._send(200, store.reject_task(task_id))
                    if action == "run":
                        return self._send(200, store.run_task(task_id))
            except PermissionError as exc:
                return self._send(409, {"error": str(exc)})
            except KeyError as exc:
                return self._send(404, {"error": f"not found: {exc}"})
            except (ValueError, TypeError) as exc:
                return self._send(400, {"error": str(exc)})
            return self._send(404, {"error": "not found"})

        def do_DELETE(self):
            path = urlparse(self.path).path
            if not self._authorized():
                return self._send(401, {"error": "unauthorized"})
            parts = path.strip("/").split("/")
            if len(parts) == 3 and parts[:2] == ["api", "ledger"]:
                try:
                    return self._send(200, engine.delete_ledger(int(parts[2])))
                except KeyError:
                    return self._send(404, {"error": "not found"})
            if len(parts) == 3 and parts[:2] == ["api", "memory"]:
                if store.delete_memory(int(parts[2])):
                    return self._send(200, {"deleted": True})
                return self._send(404, {"error": "not found"})
            return self._send(404, {"error": "not found"})

    return Handler


def main():
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8787"))
    db_path = os.environ.get("DB_PATH", str(ROOT / "personal_ai_os.db"))
    store = Store(db_path)
    engine = Engine(store, lambda eco: make_provider(eco=eco))
    seed = ROOT / "seed_goals.json"
    if seed.is_file():
        added = engine.seed_goals(json.loads(seed.read_text(encoding="utf-8")))
        if added:
            print(f"Seeded {added} goals from seed_goals.json")
    engine.start()
    store.audit("server_started", f"{host}:{port} provider={make_provider().name}")
    server = ThreadingHTTPServer((host, port), make_handler(store, engine))
    print(f"Personal AI OS v0.3 — http://{host}:{port} "
          f"(provider: {make_provider().name}, autopilot: "
          f"{'on' if engine.status()['autopilot'] else 'off'})")
    server.serve_forever()


if __name__ == "__main__":
    main()
