import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.pop("ANTHROPIC_API_KEY", None)
os.environ.pop("OPENAI_API_KEY", None)

import engine as eng_mod  # noqa: E402
from app import DemoProvider, Store  # noqa: E402
from engine import Engine, extract_actions, extract_json, find_secrets  # noqa: E402


class ScriptedProvider:
    """Fake model: answers by the engine's `expect` hint, records every call."""
    name = "scripted"
    model = "scripted-1"

    def __init__(self):
        self.plan = None
        self.executor_text = "Deliverable done."
        self.qa_answers = []  # consumed in order; default pass
        self.prompts = []

    def run(self, task, memory):
        self.prompts.append((task["agent_id"], task.get("_expect"), task["prompt"]))
        e = task.get("_expect")
        if e == "plan":
            text = self.plan if self.plan is not None else json.dumps({"steps": [
                {"agent": "research", "mode": "CONSULT", "title": "R", "prompt": "find"},
                {"agent": "strategist", "mode": "CONSULT", "title": "D", "prompt": "decide"},
                {"agent": "business", "mode": "EXECUTE", "title": "X", "prompt": "ship"}]})
        elif e == "decision":
            text = json.dumps({"question": "Which channel?", "choice": "Instagram reels",
                               "reasoning": "best reach", "confidence": 0.8,
                               "revisit_if": "reach drops 30%"})
        elif e == "qa":
            text = json.dumps(self.qa_answers.pop(0) if self.qa_answers
                              else {"pass": True, "issues": []})
        elif e == "summary":
            text = "Shipped 3 reels.\nLESSON: film in batches\nNEXT: film the next batch"
        else:
            text = self.executor_text if task["agent_id"] == "business" else "facts"
        return {"text": text, "model": self.model, "input_tokens": 100, "output_tokens": 50}


ACTION = '```actions\n[{"type":"%s","target":"%s","content":"%s"}]\n```'


class EngineTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(os.path.join(self.tmp.name, "t.db"))
        self.p = ScriptedProvider()
        self.engine = Engine(self.store, lambda eco: self.p)
        self.goal = self.engine.create_goal("Grow Elegant Baby", "business", 4)

    def tearDown(self):
        self.tmp.cleanup()

    def cycle(self):
        return self.engine.run_cycle(self.goal["id"])

    # ---------------------------------------------------------------- loop
    def test_full_cycle_with_qa_decision_lesson_and_next(self):
        c = self.cycle()
        self.assertEqual(c["status"], "done", c["summary"])
        self.assertEqual(self.engine.list_decisions()[0]["choice"], "Instagram reels")
        self.assertEqual(self.engine.get_goal(self.goal["id"])["next_step"], "film the next batch")
        self.assertEqual(self.engine.list_lessons()[0]["text"], "film in batches")
        self.assertEqual([p[0] for p in self.p.prompts],
                         ["chief", "research", "strategist", "business", "qa", "chief"])

    def test_final_decisions_and_lessons_fed_into_next_plan(self):
        self.cycle()
        self.cycle()
        plan2 = [p[2] for p in self.p.prompts if p[1] == "plan"][1]
        self.assertIn("FINAL", plan2)
        self.assertIn("Instagram reels", plan2)
        self.assertIn("film in batches", plan2)

    def test_reversed_decision_no_longer_final(self):
        self.cycle()
        self.engine.reverse_decision(self.engine.list_decisions()[0]["id"], "reach dropped")
        self.assertEqual(self.engine._final_decisions_text(self.goal["id"]), "(none yet)")

    def test_garbage_plan_falls_back_and_strategist_always_included(self):
        self.p.plan = "I refuse to output JSON"
        steps = json.loads(self.cycle()["plan"])
        self.assertTrue(any(s["agent"] == "strategist" for s in steps))
        self.p.plan = json.dumps({"steps": [{"agent": "research", "prompt": "x"},
                                            {"agent": "hacker", "prompt": "y"}]})
        self.assertEqual([s["agent"] for s in json.loads(self.cycle()["plan"])],
                         ["strategist", "research"])

    # ------------------------------------------------------------------ QA
    def test_qa_fail_triggers_one_redo_then_pass(self):
        self.p.executor_text = "v1 " + ACTION % ("send", "supplier", "hi")
        self.p.qa_answers = [{"pass": False, "issues": ["missing price"]},
                             {"pass": True, "issues": []}]
        self.cycle()
        redo = [p for p in self.p.prompts if "QA sent your first version back" in p[2]]
        self.assertEqual(len(redo), 1)
        self.assertIn("missing price", redo[0][2])
        self.assertEqual(len(self.engine.list_actions()), 1)  # delivered after redo passed

    def test_qa_fail_twice_blocks_delivery(self):
        self.p.executor_text = ACTION % ("send", "supplier", "hi")
        self.p.qa_answers = [{"pass": False, "issues": ["wrong"]},
                             {"pass": False, "issues": ["still wrong"]}]
        self.cycle()
        self.assertEqual(self.engine.list_actions(), [])
        events = [a["event"] for a in self.store.list_audit()]
        self.assertIn("qa_held_actions", events)

    def test_paused_qa_is_skipped(self):
        self.engine.set_agent_enabled("qa", False)
        self.cycle()
        self.assertNotIn("qa", [p[0] for p in self.p.prompts])

    # --------------------------------------------------------- permissions
    def test_default_policy_asks_before_external_actions(self):
        self.p.executor_text = ACTION % ("publish", "Instagram", "New arrivals!")
        self.cycle()
        a = self.engine.list_actions()[0]
        self.assertEqual(a["status"], "pending")
        done = self.engine.decide_action(a["id"], True)
        self.assertEqual(done["status"], "ready")
        self.assertIn("nothing was sent", done["note"])

    def test_auto_policy_dispatches_with_connector(self):
        self.engine.set_permissions({"action_policy": {"send": "auto"}})
        sent = []
        self.engine.dispatchers["send"] = lambda a: sent.append(a["target"]) or "sent"
        self.p.executor_text = ACTION % ("send", "supplier", "hi")
        self.cycle()
        self.assertEqual(sent, ["supplier"])
        self.assertEqual(self.engine.list_actions()[0]["status"], "done")

    def test_spend_and_sign_can_never_be_auto(self):
        with self.assertRaises(ValueError):
            self.engine.set_permissions({"action_policy": {"spend": "auto"}})
        with self.assertRaises(ValueError):
            self.engine.set_permissions({"action_policy": {"sign": "auto"}})

    def test_agent_without_permission_is_blocked(self):
        self.engine.set_permissions({"agent_permissions": {"business": []}})
        self.p.executor_text = ACTION % ("send", "supplier", "hi")
        self.cycle()
        a = self.engine.list_actions()[0]
        self.assertEqual(a["status"], "blocked")
        self.assertIn("permission", a["note"])

    def test_security_blocks_and_redacts_secrets(self):
        key = "sk-ant-api03-" + "x" * 30
        self.p.executor_text = "here " + key + " " + ACTION % ("send", "x", "key " + key)
        self.cycle()
        a = self.engine.list_actions()[0]
        self.assertEqual(a["status"], "blocked")
        self.assertNotIn(key, a["content"])
        for t in self.store.list_tasks():
            self.assertNotIn(key, t["result"] or "")
        self.assertTrue(find_secrets("card 4111 1111 1111 1111"))
        self.assertFalse(find_secrets("call 5555 1234 tomorrow"))

    # -------------------------------------------------------------- money
    def test_finance_separates_actual_and_expected(self):
        self.engine.add_ledger("revenue", 364, "QAR", "actual", "3 pre-orders",
                               agent_id="business")
        self.engine.add_ledger("revenue", 1000, "USD", "expected", "forecast")
        self.engine.add_ledger("expense", 10, "USD", "actual", "domain")
        f = self.engine.finance()
        self.assertAlmostEqual(f["revenue_actual_usd"], 100.0)
        self.assertEqual(f["revenue_expected_usd"], 1000.0)
        self.assertAlmostEqual(f["net_profit_actual_usd"], 90.0)
        self.assertEqual(f["budget_remaining_usd"], 40.0)
        biz = [a for a in self.engine.agent_stats() if a["id"] == "business"][0]
        self.assertAlmostEqual(biz["revenue_usd"], 100.0)
        with self.assertRaises(ValueError):
            self.engine.add_ledger("revenue", -5)

    def test_budget_exhausted_stops_work_and_blocks_spend(self):
        self.engine.add_ledger("expense", 50, "USD", "actual", "used it all")
        self.assertEqual(self.cycle()["status"], "budget_stop")
        self.engine.configure({"budget_usd": 100})  # 50 USD left; 100 QAR = 27.5 USD
        self.p.executor_text = ('```actions\n[{"type":"spend","target":"ads","content":"x",'
                                '"amount":100,"currency":"QAR"}]\n```')
        self.cycle()
        a = self.engine.list_actions()[0]
        self.assertEqual(a["status"], "pending")
        self.assertEqual(self.engine.decide_action(a["id"], True)["status"], "ready")
        self.engine.add_ledger("expense", 30, "USD", "actual", "more")
        self.cycle()  # remaining now 20 USD < 100 QAR
        a2 = self.engine.list_actions()[0]
        self.assertEqual(self.engine.decide_action(a2["id"], True)["status"], "blocked")

    def test_daily_token_cap(self):
        self.engine.configure({"daily_token_cap": 200})
        self.assertEqual(self.cycle()["status"], "budget_stop")
        self.engine.configure({"autopilot": True})
        self.assertEqual(self.engine.tick(), "budget")

    # ------------------------------------------------------ emergency stop
    def test_emergency_stop_halts_everything(self):
        self.engine.configure({"autopilot": True})
        self.engine.emergency_stop()
        self.assertFalse(self.engine.status()["autopilot"])
        self.assertEqual(self.engine.tick(), "halted")
        with self.assertRaises(RuntimeError):
            self.engine.run_cycle(self.goal["id"])
        with self.assertRaises(ValueError):
            self.engine.configure({"autopilot": True})
        self.engine.release()
        self.assertEqual(self.cycle()["status"], "done")

    def test_ceo_cannot_be_paused_and_paused_agents_leave_plans(self):
        with self.assertRaises(ValueError):
            self.engine.set_agent_enabled("chief", False)
        self.engine.set_agent_enabled("research", False)
        steps = json.loads(self.cycle()["plan"])
        self.assertNotIn("research", [s["agent"] for s in steps])

    # ------------------------------------------------------------ autopilot
    def test_autopilot_picks_priority_then_rotates(self):
        self.assertEqual(self.engine.tick(), "off")
        hi = self.engine.create_goal("Finals", "academic", 5)
        self.engine.configure({"autopilot": True, "digest_hour": 23})
        self.store.set_setting("last_digest", eng_mod.qatar_today())
        self.assertEqual(self.engine.tick(), f"cycle:{hi['id']}")
        self.assertEqual(self.engine.tick(), f"cycle:{self.goal['id']}")
        self.assertEqual(self.engine.tick(), "idle")

    def test_daily_report_has_required_sections_and_money(self):
        self.engine.add_ledger("revenue", 50, "USD", "actual")
        self.engine.write_digest()
        body = [p[2] for p in self.p.prompts if "daily report" in p[2]][0]
        for h in ("Done today", "Actual revenue", "Needs your approval"):
            self.assertIn(h, body)
        self.assertIn('"revenue_actual_usd": 50.0', body)
        self.assertIsNotNone(self.engine.latest_report())

    def test_overview_notifications_export(self):
        self.p.executor_text = ACTION % ("publish", "IG", "x")
        self.engine.set_permissions({"agent_permissions": {"business": ["publish"]}})
        self.cycle()
        o = self.engine.overview()
        self.assertEqual(o["approvals_pending"], 1)
        self.assertEqual(o["agents_total"], 12)
        self.assertIn("approvals", [n["key"] for n in self.engine.notifications()])
        ex = self.engine.export_all()
        for k in ("memory", "goals", "decisions", "lessons", "ledger", "agent_performance"):
            self.assertIn(k, ex)

    def test_seed_adds_only_missing_titles(self):
        self.assertEqual(self.engine.seed_goals([{"title": "Grow Elegant Baby"},
                                                 {"title": "New", "agent_id": "ops"}]), 1)

    def test_demo_provider_cycle_is_labelled_and_unreviewed(self):
        e = Engine(self.store, lambda eco: DemoProvider())
        self.assertEqual(e.run_cycle(self.goal["id"])["status"], "done")
        self.assertIn("DEMO", e.list_decisions()[0]["choice"])
        qa = [t["qa_status"] for t in self.store.list_tasks() if t["qa_status"]]
        self.assertEqual(qa, ["unreviewed"])

    def test_validation_and_extractors(self):
        with self.assertRaises(ValueError):
            self.engine.create_goal("x", "chief")
        with self.assertRaises(ValueError):
            self.engine.create_goal("x", "ops", 9)
        self.assertEqual(extract_json('blah ```json\n{"a":1}\n``` x'), {"a": 1})
        self.assertIsNone(extract_json("no json"))
        self.assertEqual(extract_actions('```actions\n[{"type":"nuke"}]\n```'), [])


if __name__ == "__main__":
    unittest.main()
