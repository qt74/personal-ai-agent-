import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.pop("ANTHROPIC_API_KEY", None)
os.environ.pop("OPENAI_API_KEY", None)

from app import DemoProvider, Store  # noqa: E402
from engine import Engine, extract_actions, extract_json  # noqa: E402


class ScriptedProvider:
    """Fake model: answers by the engine's `expect` hint, records prompts."""
    name = "scripted"
    model = "scripted-1"

    def __init__(self, plan=None, executor_text="Deliverable done."):
        self.plan = plan
        self.executor_text = executor_text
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
        elif e == "summary":
            text = "Shipped 3 reels.\nNEXT: film the next batch"
        else:
            text = self.executor_text if task["agent_id"] == "business" else "facts"
        return {"text": text, "model": self.model, "input_tokens": 100, "output_tokens": 50}


class EngineTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(os.path.join(self.tmp.name, "t.db"))
        self.provider = ScriptedProvider()
        self.engine = Engine(self.store, lambda eco: self.provider)
        self.goal = self.engine.create_goal("Grow Elegant Baby", "business", 4)

    def tearDown(self):
        self.tmp.cleanup()

    def test_full_cycle_records_decision_summary_and_next_step(self):
        c = self.engine.run_cycle(self.goal["id"])
        self.assertEqual(c["status"], "done", c["summary"])
        d = self.engine.list_decisions()
        self.assertEqual(d[0]["choice"], "Instagram reels")
        self.assertEqual(d[0]["status"], "final")
        g = self.engine.get_goal(self.goal["id"])
        self.assertEqual(g["next_step"], "film the next batch")
        agents = [p[0] for p in self.provider.prompts]
        self.assertEqual(agents, ["chief", "research", "strategist", "business", "chief"])

    def test_final_decisions_fed_into_next_plan(self):
        self.engine.run_cycle(self.goal["id"])
        self.engine.run_cycle(self.goal["id"])
        plan_prompts = [p[2] for p in self.provider.prompts if p[1] == "plan"]
        self.assertIn("FINAL", plan_prompts[1])
        self.assertIn("Instagram reels", plan_prompts[1])

    def test_reversed_decision_no_longer_final(self):
        self.engine.run_cycle(self.goal["id"])
        did = self.engine.list_decisions()[0]["id"]
        self.engine.reverse_decision(did, "reach dropped")
        self.assertEqual(self.engine._final_decisions_text(self.goal["id"]), "(none yet)")

    def test_garbage_plan_falls_back_and_strategist_always_included(self):
        self.provider.plan = "I refuse to output JSON"
        c = self.engine.run_cycle(self.goal["id"])
        self.assertEqual(c["status"], "done")
        steps = json.loads(c["plan"])
        self.assertTrue(any(s["agent"] == "strategist" for s in steps))
        self.provider.plan = json.dumps({"steps": [
            {"agent": "research", "prompt": "x"}, {"agent": "hacker", "prompt": "y"}]})
        steps = json.loads(self.engine.run_cycle(self.goal["id"])["plan"])
        self.assertEqual([s["agent"] for s in steps], ["strategist", "research"])

    def test_full_autonomy_auto_approves_actions_but_never_fakes_dispatch(self):
        self.provider.executor_text = ('Post ready.\n```actions\n[{"type":"publish",'
                                       '"target":"Instagram","content":"New arrivals!"}]\n```')
        self.engine.run_cycle(self.goal["id"])
        a = self.engine.list_actions()[0]
        self.assertEqual(a["status"], "ready")
        self.assertIn("no 'publish' connector", a["note"])

    def test_dispatcher_runs_when_installed(self):
        sent = []
        self.engine.dispatchers["send"] = lambda a: sent.append(a["target"]) or "sent"
        self.provider.executor_text = '```actions\n[{"type":"send","target":"supplier","content":"hi"}]\n```'
        self.engine.run_cycle(self.goal["id"])
        self.assertEqual(sent, ["supplier"])
        self.assertEqual(self.engine.list_actions()[0]["status"], "done")

    def test_gated_autonomy_queues_actions(self):
        self.engine.configure({"autonomy": "gated"})
        self.provider.executor_text = '```actions\n[{"type":"spend","target":"ads","content":"50 QAR"}]\n```'
        self.engine.run_cycle(self.goal["id"])
        a = self.engine.list_actions()[0]
        self.assertEqual(a["status"], "pending")
        self.assertEqual(self.engine.decide_action(a["id"], False)["status"], "rejected")

    def test_budget_cap_stops_cycle(self):
        self.engine.configure({"daily_token_cap": 200})  # each step uses 150
        c = self.engine.run_cycle(self.goal["id"])
        self.assertEqual(c["status"], "budget_stop")
        self.engine.configure({"autopilot": True})
        self.assertEqual(self.engine.tick(), "budget")

    def test_autopilot_off_does_nothing_and_on_picks_priority(self):
        self.assertEqual(self.engine.tick(), "off")
        hi = self.engine.create_goal("Finals", "academic", 5)
        self.engine.configure({"autopilot": True, "digest_hour": 23})
        self.store.set_setting("last_digest", __import__("engine").qatar_today())
        self.assertEqual(self.engine.tick(), f"cycle:{hi['id']}")
        self.assertEqual(self.engine.tick(), f"cycle:{self.goal['id']}")
        self.assertEqual(self.engine.tick(), "idle")  # both worked within interval

    def test_paused_goal_skipped(self):
        self.engine.set_goal_status(self.goal["id"], "paused")
        self.assertIsNone(self.engine.pick_goal())

    def test_demo_provider_cycle_is_labelled(self):
        eng = Engine(self.store, lambda eco: DemoProvider())
        c = eng.run_cycle(self.goal["id"])
        self.assertEqual(c["status"], "done")
        self.assertIn("DEMO", eng.list_decisions()[0]["choice"])

    def test_validation(self):
        with self.assertRaises(ValueError):
            self.engine.create_goal("x", "chief")
        with self.assertRaises(ValueError):
            self.engine.create_goal("x", "ops", 9)
        with self.assertRaises(ValueError):
            self.engine.configure({"autonomy": "yolo"})

    def test_extractors(self):
        self.assertEqual(extract_json('blah ```json\n{"a":1}\n``` x'), {"a": 1})
        self.assertIsNone(extract_json("no json"))
        self.assertEqual(extract_actions('```actions\n[{"type":"nuke"}]\n```'), [])


if __name__ == "__main__":
    unittest.main()
