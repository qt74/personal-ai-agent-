import json
import os
import unittest

from legal_sync.connectors import SyntheticCourtConnector
from legal_sync.seed import seed
from legal_sync.server import Api, Principal
from legal_sync.store import Store


class ApiTestCase(unittest.TestCase):
    tokens = ""

    def setUp(self):
        os.environ["LEGAL_SYNC_TOKENS"] = self.tokens
        self.store = Store()
        self.addCleanup(self.store.close)
        self.addCleanup(os.environ.pop, "LEGAL_SYNC_TOKENS", None)
        seed(self.store)
        self.api = Api(self.store, SyntheticCourtConnector())

    def get(self, path, headers=None):
        return self.api.handle("GET", path, {}, {}, headers or {})

    def post(self, path, body=None, headers=None):
        return self.api.handle("POST", path, {}, body or {}, headers or {})


class RoutingTests(ApiTestCase):
    def test_overview_reports_the_data_source_honestly(self):
        code, data = self.get("/api/overview")
        self.assertEqual(code, 200)
        self.assertEqual(data["data_source"], "synthetic_fixtures")
        self.assertEqual(data["connector"]["mode"], "synthetic")
        self.assertTrue(data["dev_mode"])

    def test_time_saved_is_null_until_a_baseline_is_measured(self):
        _, data = self.get("/api/overview")
        self.assertIsNone(data["time"]["time_saved_per_case_seconds"])
        self.assertIn("not estimated", data["time"]["basis"])

    def test_time_saved_is_computed_once_a_baseline_exists(self):
        self.post("/api/sync", {"mode": "manual"})
        self.post("/api/measure", {"kind": "manual_baseline", "seconds": 600, "note": "stopwatch"})
        _, data = self.get("/api/overview")
        self.assertIsNotNone(data["time"]["time_saved_per_case_seconds"])
        self.assertGreater(data["time"]["time_saved_per_case_seconds"], 0)

    def test_accuracy_endpoint_labels_its_scope(self):
        code, data = self.get("/api/accuracy")
        self.assertEqual(code, 200)
        self.assertIn("not a production accuracy figure", data["scope"])
        self.assertEqual(data["measured"]["documents"], 10)

    def test_sync_then_case_detail_shows_provenance(self):
        self.post("/api/sync", {"mode": "manual"})
        code, data = self.get("/api/cases/1")
        self.assertEqual(code, 200)
        self.assertTrue(data["current"])
        for field in data["current"].values():
            self.assertIsNotNone(field["source_document_id"])

    def test_case_sync_only_touches_that_case(self):
        code, report = self.post("/api/sync", {"mode": "case", "case_id": 2})
        self.assertEqual(code, 200)
        self.assertLess(report["docs_seen"], 10)
        cases = {d.get("case_id") for d in report["documents"] if d.get("case_id")}
        self.assertEqual(cases, {2})

    def test_case_mode_requires_a_case_id(self):
        code, data = self.post("/api/sync", {"mode": "case"})
        self.assertEqual(code, 400)
        self.assertIn("case_id", data["error"])

    def test_unknown_route_is_404(self):
        code, _ = self.get("/api/nope")
        self.assertEqual(code, 404)

    def test_document_endpoint_returns_the_extraction_payload(self):
        self.post("/api/sync", {"mode": "manual"})
        code, data = self.get("/api/documents/1")
        self.assertEqual(code, 200)
        self.assertIn("fields", data["extraction"])

    def test_bulk_import_route_accepts_text_documents(self):
        code, report = self.post("/api/import", {"documents": [
            {"name": "notice.txt",
             "text": "إشعار بموعد جلسة\nرقم القضية: 412 لسنة 2025\n"
                     "موعد الجلسة القادمة: 03/02/2026\n"}]})
        self.assertEqual(code, 200)
        self.assertEqual(report["docs_new"], 1)

    def test_import_without_documents_is_rejected(self):
        code, _ = self.post("/api/import", {"documents": []})
        self.assertEqual(code, 400)


class AuthTests(ApiTestCase):
    tokens = "tok-admin:admin:ops,tok-lawyer:lawyer:khalid,tok-clerk:clerk:sara,tok-view:viewer:guest"

    def auth(self, token):
        return {"Authorization": f"Bearer {token}"}

    def test_requests_without_a_token_are_rejected(self):
        self.assertEqual(self.get("/api/overview")[0], 401)
        self.assertEqual(self.get("/api/overview", {"Authorization": "Bearer nope"})[0], 401)

    def test_viewer_can_read_but_not_sync(self):
        self.assertEqual(self.get("/api/overview", self.auth("tok-view"))[0], 200)
        self.assertEqual(self.post("/api/sync", {"mode": "manual"}, self.auth("tok-view"))[0], 403)

    def test_clerk_may_sync(self):
        self.assertEqual(self.post("/api/sync", {"mode": "manual"}, self.auth("tok-clerk"))[0], 200)

    def test_clerk_may_not_approve_a_critical_field(self):
        self.post("/api/sync", {"mode": "manual"}, self.auth("tok-clerk"))
        item = [r for r in self.store.open_reviews() if r["field"] == "court_fees"][0]
        code, data = self.post(f"/api/reviews/{item['id']}/approve", {}, self.auth("tok-clerk"))
        self.assertEqual(code, 403)
        self.assertIn("lawyer", data["error"])

    def test_lawyer_may_approve_a_critical_field(self):
        self.post("/api/sync", {"mode": "manual"}, self.auth("tok-clerk"))
        item = [r for r in self.store.open_reviews() if r["field"] == "court_fees"][0]
        code, _ = self.post(f"/api/reviews/{item['id']}/approve", {}, self.auth("tok-lawyer"))
        self.assertEqual(code, 200)
        self.assertEqual(self.store.current_value(item["case_id"], "court_fees")["approved_by"],
                         "khalid")

    def test_clerk_may_not_roll_back_or_control_agents(self):
        self.assertEqual(self.post("/api/rollback", {"case_id": 1, "field": "circuit"},
                                   self.auth("tok-clerk"))[0], 403)
        self.assertEqual(self.post("/api/agents/data_sync/pause", {}, self.auth("tok-clerk"))[0], 403)

    def test_admin_can_pause_and_resume_an_agent(self):
        code, _ = self.post("/api/agents/data_sync/pause", {"reason": "maintenance"},
                            self.auth("tok-admin"))
        self.assertEqual(code, 200)
        state = self.store.one("SELECT * FROM agent_state WHERE agent='data_sync'")
        self.assertEqual(state["enabled"], 0)
        self.assertEqual(state["paused_reason"], "maintenance")
        self.post("/api/agents/data_sync/resume", {}, self.auth("tok-admin"))
        self.assertEqual(self.store.one(
            "SELECT enabled FROM agent_state WHERE agent='data_sync'")["enabled"], 1)

    def test_role_actions_are_attributed_in_the_audit_log(self):
        self.post("/api/sync", {"mode": "manual"}, self.auth("tok-clerk"))
        actors = {a["actor"] for a in self.store.query("SELECT actor FROM audit_log")}
        self.assertIn("user:sara", actors)


class PrincipalTests(unittest.TestCase):
    def test_role_ranking(self):
        self.assertTrue(Principal("a", "admin").can("rollback"))
        self.assertTrue(Principal("l", "lawyer").can("review_critical"))
        self.assertFalse(Principal("c", "clerk").can("review_critical"))
        self.assertFalse(Principal("v", "viewer").can("sync"))
        self.assertTrue(Principal("v", "viewer").can("read"))


if __name__ == "__main__":
    unittest.main()
