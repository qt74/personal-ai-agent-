import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.pop("ANTHROPIC_API_KEY", None)
os.environ.pop("OPENAI_API_KEY", None)

from app import DemoProvider, Store  # noqa: E402


class PersonalAiOsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(os.path.join(self.tmp.name, "test.db"))

    def tearDown(self):
        self.tmp.cleanup()

    def test_agents_seeded_with_real_status(self):
        agents = self.store.list_agents()
        self.assertEqual({a["id"] for a in agents},
                         {"chief", "research", "strategist", "ops", "developer",
                          "marketing", "finance", "assistant", "academic",
                          "business", "qa", "security"})
        self.assertTrue(all(a["status"] == "idle" for a in agents))

    def test_approval_gate_blocks_run_until_approved(self):
        task = self.store.create_task("Publish post", "business", "EXECUTE",
                                      "Publish the Eid post", requires_approval=True)
        with self.assertRaises(PermissionError):
            self.store.run_task(task["id"], provider=DemoProvider())
        self.store.approve_task(task["id"])
        done = self.store.run_task(task["id"], provider=DemoProvider())
        self.assertEqual(done["status"], "done")
        self.assertIn("DEMO MODE", done["result"])

    def test_rejected_task_cannot_run(self):
        task = self.store.create_task("Spend money", "chief", "EXECUTE",
                                      "Buy credits", requires_approval=True)
        self.store.reject_task(task["id"])
        with self.assertRaises((PermissionError, ValueError)):
            self.store.run_task(task["id"], provider=DemoProvider())

    def test_memory_crud(self):
        entry = self.store.upsert_memory("university", "Lusail University")
        self.assertEqual(entry["value"], "Lusail University")
        self.store.upsert_memory("university", "Lusail University, Qatar")
        values = [m["value"] for m in self.store.list_memory()]
        self.assertEqual(values, ["Lusail University, Qatar"])
        self.assertTrue(self.store.delete_memory(entry["id"]))
        self.assertEqual(self.store.list_memory(), [])

    def test_demo_run_records_cost_and_audit(self):
        task = self.store.create_task("Plan week", "chief", "CONSULT",
                                      "Plan my study week")
        done = self.store.run_task(task["id"], provider=DemoProvider())
        self.assertEqual(done["provider"], "demo")
        costs = self.store.cost_summary()
        self.assertEqual(len(costs["entries"]), 1)
        self.assertGreater(costs["total_tokens"], 0)
        events = [a["event"] for a in self.store.list_audit()]
        for expected in ("task_created", "task_run_started", "task_done"):
            self.assertIn(expected, events)

    def test_invalid_agent_and_mode_rejected(self):
        with self.assertRaises(ValueError):
            self.store.create_task("x", "nope", "CONSULT", "y")
        with self.assertRaises(ValueError):
            self.store.create_task("x", "chief", "YOLO", "y")


if __name__ == "__main__":
    unittest.main()
