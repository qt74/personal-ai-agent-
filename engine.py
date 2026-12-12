"""Best-Self Engine — v0.2

Turns the Personal AI OS from "agents that wait for a Run button" into a
company that works on its own:

  goal ──► Chief plans a cycle ──► Research ──► Strategist DECIDES ──► Executors deliver
                ▲                                     │ (decision log: final)          │
                └──────────── Chief summarises, sets NEXT step ◄──────────────────────┘

* Decisions are written once to the decision log with a `revisit_if` trigger.
  Every later plan sees them as FINAL, so the system never re-litigates.
* Autopilot thread runs cycles on a timer (highest priority, least recently
  worked goal first) and writes one daily digest.
* Autonomy: "full" (default, CEO's choice) auto-approves real-world actions
  into the outbox; "gated" queues them for approval. Actions only dispatch
  when a connector for that action type is registered — none are faked.
* Guard rails that never need a check-in: daily token/USD cap, kill switch
  (autopilot off), audit log of every step.

Standard library only, like app.py. This module never imports app.py.
"""
import json
import re
import threading
import time
from datetime import datetime, timedelta, timezone

QATAR = timezone(timedelta(hours=3))
WORKER_AGENTS = ("research", "strategist", "business", "academic", "ops")
EXECUTORS = ("business", "academic", "ops")
ACTION_TYPES = ("send", "publish", "spend", "book")
MAX_STEPS = 4

DOCTRINE = """You are part of Abdelrahman's Best-Self Engine: the version of him that never gets tired, never procrastinates and never second-guesses a decision.
Operating rules:
1. Bias to action. When ~70% of the information is in, decide. Name what is missing instead of waiting for it.
2. Every option list ends with a pick. One decision, one owner, one deadline.
3. Decided means decided. Decisions marked FINAL are not reopened unless their revisit trigger has actually fired; build on them.
4. Do the smallest step that moves the goal today. Done beats perfect. Produce the thing itself, not a plan to produce it.
5. Research answers a specific question, time-boxed. No topic tours.
6. Confident, never fake: separate facts from assumptions, and mark any price, date, law or number you could not verify as [VERIFY].
7. Time zone Asia/Qatar, currency QAR. Write in the goal's language (Arabic goals: Gulf dialect)."""


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def qatar_today():
    return datetime.now(QATAR).date().isoformat()


def qatar_day_start_utc():
    d = datetime.now(QATAR).replace(hour=0, minute=0, second=0, microsecond=0)
    return d.astimezone(timezone.utc).isoformat(timespec="seconds")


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
                        "content": str(it.get("content", ""))[:4000]})
    return out


class BudgetExceeded(Exception):
    pass


class Engine:
    def __init__(self, store, provider_factory):
        self.store = store
        self.provider_factory = provider_factory  # callable(eco: bool) -> provider
        self.dispatchers = {}  # action type -> callable(action) ; none by default
        self._cycle_lock = threading.Lock()
        self._thread = None
        self._stop = threading.Event()
        self._init_tables()

    # ------------------------------------------------------------------ schema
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
            """)
            cols = {r["name"] for r in c.execute("PRAGMA table_info(tasks)")}
            for col, ddl in (("goal_id", "INTEGER"), ("cycle_id", "INTEGER"),
                             ("step", "INTEGER")):
                if col not in cols:
                    c.execute(f"ALTER TABLE tasks ADD COLUMN {col} {ddl}")
            for k, v in (("autopilot", "0"), ("autonomy", "full"),
                         ("interval_min", "60"), ("daily_token_cap", "150000"),
                         ("daily_usd_cap", "2"), ("digest_hour", "21"),
                         ("last_digest", "")):
                c.execute("INSERT OR IGNORE INTO settings VALUES (?,?)", (k, v))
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

    # ------------------------------------------------------------------ goals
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
        return self._q("SELECT * FROM goals ORDER BY status='active' DESC, priority DESC, id")

    def set_goal_status(self, gid, status):
        if status not in ("active", "paused", "done"):
            raise ValueError("bad status")
        self.get_goal(gid)
        self._x("UPDATE goals SET status=?, updated_at=? WHERE id=?", (status, now_iso(), gid))
        self.store.audit("goal_" + status, f"#{gid}")
        return self.get_goal(gid)

    def seed_goals(self, goals):
        if self._q("SELECT 1 FROM goals LIMIT 1"):
            return 0
        for g in goals:
            self.create_goal(g["title"], g.get("agent_id", "ops"), g.get("priority", 3),
                             g.get("deadline"), g.get("notes", ""))
        return len(goals)

    # -------------------------------------------------------------- decisions
    def list_decisions(self, goal_id=None, limit=100):
        if goal_id:
            return self._q("SELECT * FROM decisions WHERE goal_id=? ORDER BY id DESC LIMIT ?",
                           (goal_id, limit))
        return self._q("SELECT * FROM decisions ORDER BY id DESC LIMIT ?", (limit,))

    def reverse_decision(self, did, reason=""):
        rows = self._q("SELECT * FROM decisions WHERE id=?", (did,))
        if not rows:
            raise KeyError(did)
        self._x("UPDATE decisions SET status='reversed' WHERE id=?", (did,))
        self.store.audit("decision_reversed", f"#{did} {reason}")
        return self._q("SELECT * FROM decisions WHERE id=?", (did,))[0]

    # ---------------------------------------------------------------- actions
    def list_actions(self, limit=100):
        return self._q("SELECT * FROM actions ORDER BY id DESC LIMIT ?", (limit,))

    def _record_action(self, goal_id, cycle_id, task_id, a):
        full = self.store.get_setting("autonomy", "full") == "full"
        aid = self._x("INSERT INTO actions(goal_id,cycle_id,task_id,type,target,content,"
                      "status,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                      (goal_id, cycle_id, task_id, a["type"], a["target"], a["content"],
                       "approved" if full else "pending",
                       "auto-approved (autonomy=full)" if full else "waiting for CEO",
                       now_iso(), now_iso()))
        self.store.audit("action_" + ("auto_approved" if full else "queued"),
                         f"#{aid} {a['type']} -> {a['target']}")
        if full:
            self._dispatch(aid)
        return aid

    def _dispatch(self, aid):
        a = self._q("SELECT * FROM actions WHERE id=?", (aid,))[0]
        fn = self.dispatchers.get(a["type"])
        if not fn:
            self._x("UPDATE actions SET status='ready', note=?, updated_at=? WHERE id=?",
                    (f"approved; no '{a['type']}' connector installed yet, so nothing was "
                     f"sent. Copy it from here or add a dispatcher.", now_iso(), aid))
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
            self._x("UPDATE actions SET status='approved', updated_at=? WHERE id=?",
                    (now_iso(), aid))
            self.store.audit("action_approved", f"#{aid}")
            self._dispatch(aid)
        else:
            self._x("UPDATE actions SET status='rejected', updated_at=? WHERE id=?",
                    (now_iso(), aid))
            self.store.audit("action_rejected", f"#{aid}")
        return self._q("SELECT * FROM actions WHERE id=?", (aid,))[0]

    # ----------------------------------------------------------------- budget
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

    # ----------------------------------------------------------------- cycles
    def list_cycles(self, limit=50):
        return self._q("SELECT c.*, g.title goal_title FROM cycles c LEFT JOIN goals g "
                       "ON g.id=c.goal_id ORDER BY c.id DESC LIMIT ?", (limit,))

    def _step(self, cycle, goal, step_no, agent, mode, title, prompt, expect, provider):
        self._check_budget()
        t = self.store.create_task(title[:200], agent, mode, prompt)
        self._x("UPDATE tasks SET goal_id=?, cycle_id=?, step=? WHERE id=?",
                (goal["id"], cycle, step_no, t["id"]))
        done = self.store.run_task(t["id"], provider=provider, expect=expect)
        if done["status"] != "done":
            raise RuntimeError(f"step {step_no} failed: {done.get('result')}")
        return done

    def _final_decisions_text(self, goal_id):
        ds = self._q("SELECT * FROM decisions WHERE goal_id=? AND status='final' "
                     "ORDER BY id DESC LIMIT 12", (goal_id,))
        return "\n".join(f"- FINAL #{d['id']}: {d['question']} -> {d['choice']} "
                         f"(revisit only if: {d['revisit_if'] or 'n/a'})" for d in ds) or "(none yet)"

    def _plan(self, cycle, goal, provider):
        last = self._q("SELECT summary FROM cycles WHERE goal_id=? AND status='done' "
                       "ORDER BY id DESC LIMIT 1", (goal["id"],))
        prompt = (
            f"GOAL #{goal['id']} (priority {goal['priority']}/5): {goal['title']}\n"
            f"Owner agent: {goal['agent_id']}. Deadline: {goal['deadline'] or 'none set'}\n"
            f"Notes: {goal['notes'] or '-'}\n"
            f"Today (Qatar): {qatar_today()}\n"
            f"Decision log:\n{self._final_decisions_text(goal['id'])}\n"
            f"Last cycle: {last[0]['summary'] if last else '(first cycle)'}\n\n"
            f"Plan THIS cycle: 2-{MAX_STEPS} steps that move the goal forward today. "
            f"Agents: research (finds facts), strategist (makes ONE decision), "
            f"business / academic / ops (produce deliverables). Include exactly one "
            f"strategist step, and end with an executor step that ships something.\n"
            'Reply ONLY with JSON: {"steps":[{"agent":"research","mode":"CONSULT",'
            '"title":"...","prompt":"..."}]}')
        done = self._step(cycle, goal, 0, "chief", "CONSULT",
                          f"Plan cycle for goal #{goal['id']}", prompt, "plan", provider)
        steps = self._validate_plan(extract_json(done["result"]), goal)
        self._x("UPDATE cycles SET plan=? WHERE id=?", (json.dumps(steps, ensure_ascii=False), cycle))
        return steps

    def _validate_plan(self, data, goal):
        raw = data.get("steps") if isinstance(data, dict) else data
        steps = []
        for s in raw if isinstance(raw, list) else []:
            if not isinstance(s, dict) or s.get("agent") not in WORKER_AGENTS:
                continue
            mode = s.get("mode") if s.get("mode") in ("CONSULT", "REVIEW", "IMPROVE", "EXECUTE") else "EXECUTE"
            steps.append({"agent": s["agent"], "mode": mode,
                          "title": str(s.get("title") or s["agent"])[:200],
                          "prompt": str(s.get("prompt") or goal["title"])[:3000]})
        steps = steps[:MAX_STEPS]
        if not steps:  # unusable plan: fall back to the core loop, never stall
            steps = [
                {"agent": "research", "mode": "CONSULT", "title": "Research what blocks progress",
                 "prompt": f"Find the facts needed for the next move on: {goal['title']}"},
                {"agent": "strategist", "mode": "CONSULT", "title": "Make the call",
                 "prompt": "Decide the single most important next move."},
                {"agent": goal["agent_id"] if goal["agent_id"] in EXECUTORS else "ops",
                 "mode": "EXECUTE", "title": "Ship today's deliverable",
                 "prompt": "Produce today's deliverable for the decision above."},
            ]
        if not any(s["agent"] == "strategist" for s in steps):
            steps.insert(max(0, len(steps) - 1), {
                "agent": "strategist", "mode": "CONSULT", "title": "Make the call",
                "prompt": "Decide the single most important next move."})
            steps = steps[:MAX_STEPS + 1]
        return steps

    def run_cycle(self, goal_id, trigger="manual"):
        """Run one full plan→research→decide→execute→summarise cycle. Blocking."""
        goal = self.get_goal(goal_id)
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
            work = []
            for i, s in enumerate(steps, start=1):
                ctx = "\n\n".join(f"[{w['agent']}: {w['title']}]\n{w['out'][:clip]}" for w in work)
                prompt = (f"{s['prompt']}\n\nGOAL: {goal['title']}\n"
                          f"Decision log:\n{self._final_decisions_text(goal_id)}\n"
                          f"Work so far this cycle:\n{ctx or '(you are first)'}")
                expect = None
                if s["agent"] == "strategist":
                    expect = "decision"
                    prompt += ('\n\nMake the call now. Reply ONLY with JSON: {"question":"...",'
                               '"choice":"...","reasoning":"...","confidence":0.0-1.0,'
                               '"revisit_if":"the concrete event that would reopen this"}')
                elif s["agent"] in EXECUTORS:
                    prompt += ("\n\nProduce the deliverable itself. If it needs a real-world "
                               "action (send, publish, spend, book), list each at the very end as:\n"
                               '```actions\n[{"type":"send","target":"who/where","content":"exact text"}]\n```')
                done = self._step(cycle, goal, i, s["agent"], s["mode"], s["title"],
                                  prompt, expect, provider)
                out = done["result"] or ""
                if expect == "decision":
                    self._record_decision(goal_id, cycle, out)
                for a in extract_actions(out):
                    self._record_action(goal_id, cycle, done["id"], a)
                work.append({"agent": s["agent"], "title": s["title"], "out": out})
            summary_task = self._step(
                cycle, goal, len(steps) + 1, "chief", "REVIEW", "Close the cycle",
                "Summarise this cycle for the CEO in at most 5 lines: what shipped, the "
                "decision made, blockers. Final line must start with 'NEXT:' and name "
                "tomorrow's single next step.\n\n" +
                "\n\n".join(f"[{w['agent']}: {w['title']}]\n{w['out'][:clip]}" for w in work),
                "summary", provider)
            summary = summary_task["result"] or ""
            nxt = next((ln.split(":", 1)[1].strip() for ln in reversed(summary.splitlines())
                        if ln.strip().upper().startswith("NEXT:")), None)
            self._x("UPDATE cycles SET status='done', summary=?, finished_at=? WHERE id=?",
                    (summary, now_iso(), cycle))
            self._x("UPDATE goals SET last_cycle_at=?, next_step=COALESCE(?, next_step), "
                    "updated_at=? WHERE id=?", (now_iso(), nxt, now_iso(), goal_id))
            self.store.audit("cycle_done", f"#{cycle} goal #{goal_id}")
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

    # --------------------------------------------------------------- autopilot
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
        self.store.set_setting("last_digest", qatar_today())
        body = ("Write the CEO's end-of-day digest (max 12 lines): what moved per goal, "
                "decisions locked in, actions taken or waiting, tomorrow's top 3.\n\n"
                f"CYCLES: {json.dumps(cycles, ensure_ascii=False)[:6000]}\n"
                f"DECISIONS: {json.dumps(decs, ensure_ascii=False)[:3000]}\n"
                f"ACTIONS: {json.dumps(acts, ensure_ascii=False)[:2000]}")
        t = self.store.create_task(f"Daily digest {qatar_today()}", "chief", "REVIEW", body)
        try:
            self._check_budget()
            return self.store.run_task(
                t["id"], provider=self.provider_factory(self.store.get_setting("eco", "1") == "1"),
                expect="summary")
        except BudgetExceeded as exc:
            self.store.audit("budget_stop", f"digest: {exc}")
            return t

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
        return {"autopilot": g("autopilot", "0") == "1", "autonomy": g("autonomy", "full"),
                "interval_min": int(g("interval_min", "60") or 60),
                "daily_token_cap": int(g("daily_token_cap", "150000") or 0),
                "daily_usd_cap": float(g("daily_usd_cap", "0") or 0),
                "digest_hour": int(g("digest_hour", "21") or 21),
                "cycle_running": self._cycle_lock.locked(),
                "usage_today": self.usage_today(),
                "next_goal": (self.pick_goal() or {}).get("title")}

    def configure(self, body):
        if "autopilot" in body:
            self.store.set_setting("autopilot", "1" if body["autopilot"] else "0")
        if "autonomy" in body:
            if body["autonomy"] not in ("full", "gated"):
                raise ValueError("autonomy must be full or gated")
            self.store.set_setting("autonomy", body["autonomy"])
        for key, cast, lo, hi in (("interval_min", int, 5, 1440),
                                  ("daily_token_cap", int, 0, 10_000_000),
                                  ("daily_usd_cap", float, 0, 1000),
                                  ("digest_hour", int, 0, 23)):
            if key in body:
                v = cast(body[key])
                if not lo <= v <= hi:
                    raise ValueError(f"{key} must be between {lo} and {hi}")
                self.store.set_setting(key, v)
        return self.status()
