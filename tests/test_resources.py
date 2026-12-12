"""Tests for the community resource library and its agent wiring."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.pop("ANTHROPIC_API_KEY", None)
os.environ.pop("OPENAI_API_KEY", None)

from resources import CATEGORY_AGENT, ResourceLibrary, normalize  # noqa: E402

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "resources.json"


class NormalizeTest(unittest.TestCase):
    def test_folds_case_and_arabic_forms(self):
        self.assertEqual(normalize("Claude"), normalize("CLAUDE"))
        self.assertEqual(normalize("أدوات"), normalize("ادوات"))
        self.assertEqual(normalize("مكتبة"), normalize("مكتبه"))


class BundledDataTest(unittest.TestCase):
    def test_dataset_is_bundled_and_complete(self):
        self.assertTrue(DATA_FILE.is_file(), "data/resources.json is missing")
        payload = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        resources = payload["resources"]
        self.assertEqual(payload["count"], len(resources))
        self.assertGreaterEqual(len(resources), 72)
        slugs = [r["slug"] for r in resources]
        self.assertEqual(len(slugs), len(set(slugs)), "duplicate slugs")
        for r in resources:
            self.assertTrue(r["title"].strip(), r["slug"])
            self.assertTrue(r["category"].strip(), r["slug"])
            self.assertTrue(r["body"], r["slug"])
            self.assertTrue(r["url"].startswith("https://www.hazimai.com/"), r["slug"])
            self.assertIn(r["category"], CATEGORY_AGENT, r["slug"])


class LibraryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lib = ResourceLibrary()

    def test_loads_every_resource(self):
        self.assertEqual(len(self.lib.resources), self.lib.meta["count"])
        self.assertTrue(self.lib.meta["available"])

    def test_categories_cover_all_resources(self):
        total = sum(c["count"] for c in self.lib.categories())
        self.assertEqual(total, len(self.lib.resources))

    def test_search_matches_arabic_and_english(self):
        self.assertTrue(self.lib.search("claude"))
        self.assertTrue(self.lib.search("برومبت"))
        self.assertEqual(self.lib.search("zzz-no-such-term-zzz"), [])

    def test_search_filters_by_category_in_either_language(self):
        ar = self.lib.search(category="أمان")
        en = self.lib.search(category="Security")
        self.assertTrue(ar)
        self.assertEqual([r["slug"] for r in ar], [r["slug"] for r in en])
        self.assertTrue(all(r["category"] == "أمان" for r in ar))

    def test_card_summary_omits_body_but_keeps_counts(self):
        card = self.lib.search(limit=1)[0]
        self.assertNotIn("body", card)
        self.assertIn("body_lines", card)
        self.assertIn("agent_id", card)

    def test_get_unknown_slug_returns_none(self):
        self.assertIsNone(self.lib.get("not-a-real-slug"))

    def test_task_prompt_carries_resource_content(self):
        slug = self.lib.resources[0]["slug"]
        prompt = self.lib.task_prompt(slug, "لخّص لي الفائدة")
        resource = self.lib.get(slug)
        self.assertIn(resource["title"], prompt)
        self.assertIn(resource["url"], prompt)
        self.assertIn("لخّص لي الفائدة", prompt)

    def test_task_payload_routes_to_the_right_agent(self):
        payload = self.lib.task_payload("free-llm-api")
        self.assertEqual(payload["agent_id"], CATEGORY_AGENT["أدوات"])
        self.assertIn("Free LLM API", payload["title"])

    def test_resources_with_commands_are_approval_gated(self):
        with_cmds = next(r for r in self.lib.resources if r["commands"])
        self.assertTrue(self.lib.task_payload(with_cmds["slug"])["requires_approval"])

    def test_execute_mode_is_always_gated(self):
        payload = self.lib.task_payload(self.lib.resources[0]["slug"], mode="EXECUTE")
        self.assertTrue(payload["requires_approval"])

    def test_unknown_slug_raises(self):
        with self.assertRaises(KeyError):
            self.lib.task_payload("not-a-real-slug")

    def test_missing_data_file_degrades_quietly(self):
        with tempfile.TemporaryDirectory() as tmp:
            lib = ResourceLibrary(Path(tmp) / "absent.json")
            self.assertEqual(lib.resources, [])
            self.assertFalse(lib.meta["available"])
            self.assertEqual(lib.search("anything"), [])


if __name__ == "__main__":
    unittest.main()
