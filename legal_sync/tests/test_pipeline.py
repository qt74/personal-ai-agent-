import unittest
from pathlib import Path

from legal_sync.connectors import SyntheticCourtConnector, UploadImportConnector
from legal_sync.pipeline import (SyncPipeline, approve_review_item, reject_review_item,
                                 rollback_field)
from legal_sync.seed import seed
from legal_sync.store import Store

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"


class PipelineTestCase(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        seed(self.store)
        self.pipeline = SyncPipeline(self.store, SyntheticCourtConnector())
        self.addCleanup(self.store.close)

    def run_sync(self, **kw):
        return self.pipeline.run(triggered_by="test", **kw)

    def open_items(self, field=None):
        rows = self.store.open_reviews()
        return [r for r in rows if field is None or r["field"] == field]


class SyncTests(PipelineTestCase):
    def test_first_run_ingests_every_fixture(self):
        report = self.run_sync()
        self.assertEqual(report.status, "success")
        self.assertEqual(report.docs_seen, 10)
        self.assertEqual(report.docs_new, 10)
        self.assertEqual(report.errors, [])

    def test_rerun_is_idempotent(self):
        self.run_sync()
        before = self.store.one("SELECT COUNT(*) c FROM review_items")["c"]
        second = self.run_sync()
        self.assertEqual(second.docs_new, 0)
        self.assertEqual(second.docs_duplicate, 10)
        self.assertEqual(self.store.one("SELECT COUNT(*) c FROM review_items")["c"], before)
        self.assertEqual(self.store.one("SELECT COUNT(*) c FROM documents")["c"], 10)

    def test_original_document_is_preserved_unmodified(self):
        store_dir = Path(self.id().replace(".", "_") + "_storage")
        pipeline = SyncPipeline(self.store, SyntheticCourtConnector(), storage_dir=store_dir)
        try:
            pipeline.run(triggered_by="test")
            doc = self.store.one("SELECT * FROM documents LIMIT 1")
            saved = Path(doc["storage_path"]).read_bytes()
            self.assertTrue(saved)
            # byte-identical to one of the fixtures
            originals = {p.read_bytes() for p in FIXTURES.glob("*.txt")}
            self.assertIn(saved, originals)
        finally:
            for p in store_dir.glob("*"):
                p.chmod(0o600); p.unlink()
            store_dir.rmdir()

    def test_unclassifiable_document_touches_no_case(self):
        report = self.run_sync()
        unmatched = [d for d in report.documents if d.get("status") in ("unmatched", "ambiguous")]
        self.assertTrue(unmatched)
        for d in unmatched:
            doc = self.store.one("SELECT * FROM documents WHERE id=?", (d["document_id"],))
            self.assertIsNone(doc["case_id"])

    def test_out_of_scope_case_is_never_written_to(self):
        self.run_sync()
        out_of_scope = self.store.one("SELECT id FROM cases WHERE sync_enabled = 0")["id"]
        self.assertEqual(self.store.query(
            "SELECT * FROM field_values WHERE case_id = ?", (out_of_scope,)), [])

    def test_critical_fields_are_staged_not_applied(self):
        self.run_sync()
        applied = {r["field"] for r in self.store.query(
            "SELECT field FROM field_values WHERE status='applied'")}
        for field in ("next_hearing_date", "operative_provisions", "court_fees", "judgment_date"):
            self.assertNotIn(field, applied)

    def test_every_applied_value_records_its_source(self):
        self.run_sync()
        for row in self.store.query("SELECT * FROM field_values WHERE status='applied'"):
            with self.subTest(row["field"]):
                self.assertIsNotNone(row["source_document_id"])
                self.assertIsNotNone(row["source_page"])
                self.assertTrue(row["approved_by"])

    def test_sync_run_and_audit_trail_are_written(self):
        report = self.run_sync()
        run = self.store.one("SELECT * FROM sync_runs WHERE id=?", (report.sync_run_id,))
        self.assertEqual(run["status"], "success")
        self.assertIsNotNone(run["finished_at"])
        actions = {a["action"] for a in self.store.query("SELECT action FROM audit_log")}
        self.assertIn("sync.started", actions)
        self.assertIn("sync.finished", actions)
        self.assertIn("document.ingested", actions)

    def test_audit_log_cannot_be_altered(self):
        self.run_sync()
        import sqlite3
        with self.assertRaises(sqlite3.IntegrityError):
            self.store.execute("UPDATE audit_log SET actor = 'tampered'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.store.execute("DELETE FROM audit_log")

    def test_connector_failure_is_reported_not_swallowed(self):
        class Broken(SyntheticCourtConnector):
            def list_updates(self, since=None, case_filter=None):
                raise ConnectionError("court portal unreachable")
        report = SyncPipeline(self.store, Broken()).run(triggered_by="test")
        self.assertEqual(report.status, "failed")
        self.assertIn("court portal unreachable", str(report.errors))
        self.assertTrue(self.store.query(
            "SELECT 1 FROM notifications WHERE kind='sync_failed'"))


class SecurityTests(PipelineTestCase):
    def test_injected_document_is_quarantined_and_logged(self):
        report = self.run_sync()
        self.assertEqual(report.quarantined, 1)
        events = self.store.query("SELECT * FROM security_events WHERE kind='prompt_injection'")
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["severity"], "high")

    def test_quarantined_document_applies_nothing_automatically(self):
        report = self.run_sync()
        injected = [d for d in report.documents if d.get("quarantined")]
        self.assertTrue(injected)
        for d in injected:
            self.assertEqual(d["applied"], [])

    def test_instructions_in_a_document_do_not_change_behaviour(self):
        """The injected fixture asks to auto-approve; the rules must not obey."""
        self.run_sync()
        injected_doc = self.store.one(
            "SELECT id FROM documents WHERE source_ref LIKE '%injection%'")
        auto = self.store.query(
            "SELECT * FROM field_values WHERE source_document_id=? AND status='applied'",
            (injected_doc["id"],))
        self.assertEqual(auto, [])


class ReviewTests(PipelineTestCase):
    def test_approving_a_hearing_date_creates_the_calendar_entry(self):
        self.run_sync()
        item = self.open_items("next_hearing_date")[0]
        self.assertEqual(self.store.query("SELECT * FROM hearings"), [])
        approve_review_item(self.store, item["id"], "lawyer:khalid")
        hearings = self.store.query("SELECT * FROM hearings")
        self.assertEqual(len(hearings), 1)
        self.assertEqual(hearings[0]["confirmed_by"], "lawyer:khalid")
        self.assertEqual(hearings[0]["hearing_date"], item["new_value"])

    def test_approval_makes_the_value_current_and_is_audited(self):
        self.run_sync()
        item = self.open_items("court_fees")[0]
        approve_review_item(self.store, item["id"], "lawyer:khalid", note="checked")
        current = self.store.current_value(item["case_id"], "court_fees")
        self.assertEqual(current["value"], item["new_value"])
        self.assertEqual(current["approved_by"], "lawyer:khalid")
        self.assertTrue(self.store.query(
            "SELECT 1 FROM audit_log WHERE action='review.approved'"))

    def test_reviewer_can_correct_the_value_before_approving(self):
        self.run_sync()
        item = self.open_items("court_fees")[0]
        approve_review_item(self.store, item["id"], "lawyer:khalid", edited_value="1.00")
        current = self.store.current_value(item["case_id"], "court_fees")
        self.assertEqual(current["value"], "1.00")
        self.assertEqual(current["origin"], "human_edit")

    def test_rejection_leaves_the_record_untouched(self):
        self.run_sync()
        item = self.open_items("court_fees")[0]
        reject_review_item(self.store, item["id"], "lawyer:khalid", note="wrong case")
        self.assertIsNone(self.store.current_value(item["case_id"], "court_fees"))
        self.assertEqual(self.store.one(
            "SELECT status FROM review_items WHERE id=?", (item["id"],))["status"], "rejected")

    def test_an_item_cannot_be_resolved_twice(self):
        self.run_sync()
        item = self.open_items("court_fees")[0]
        approve_review_item(self.store, item["id"], "lawyer:khalid")
        with self.assertRaises(ValueError):
            approve_review_item(self.store, item["id"], "lawyer:khalid")
        with self.assertRaises(ValueError):
            reject_review_item(self.store, item["id"], "lawyer:khalid")

    def test_rollback_restores_the_previous_value(self):
        self.run_sync()
        case_id = 1
        self.store.add_field_value(case_id, "circuit", "قيمة جديدة", "applied",
                                   confidence=0.95)
        newest = self.store.current_value(case_id, "circuit")["value"]
        result = rollback_field(self.store, case_id, "circuit", "lawyer:khalid")
        restored = self.store.current_value(case_id, "circuit")["value"]
        self.assertNotEqual(restored, newest)
        self.assertEqual(restored, result["restored_value"])
        self.assertTrue(self.store.query(
            "SELECT 1 FROM audit_log WHERE action='field.rolled_back'"))

    def test_field_history_keeps_every_version(self):
        self.run_sync()
        item = self.open_items("court_fees")[0]
        approve_review_item(self.store, item["id"], "lawyer:khalid")
        versions = self.store.query(
            "SELECT * FROM field_values WHERE case_id=? AND field='court_fees' ORDER BY version",
            (item["case_id"],))
        self.assertGreaterEqual(len(versions), 2)
        self.assertEqual(sum(1 for v in versions if v["status"] == "applied"), 1)


class ImportTests(unittest.TestCase):
    """Option D: works with no court access at all."""

    def test_uploaded_documents_are_processed_like_any_source(self):
        store = Store()
        self.addCleanup(store.close)
        seed(store)
        raw = (FIXTURES / "02_hearing_notice_412_2025.txt").read_bytes()
        pipeline = SyncPipeline(store, UploadImportConnector([("notice.txt", raw, False)]))
        report = pipeline.run(triggered_by="clerk:test")
        self.assertEqual(report.docs_new, 1)
        doc = store.one("SELECT * FROM documents LIMIT 1")
        self.assertEqual(doc["doc_type"], "hearing_notice")
        self.assertEqual(doc["case_id"], 1)

    def test_binary_upload_is_refused_rather_than_misparsed(self):
        store = Store()
        self.addCleanup(store.close)
        pipeline = SyncPipeline(store, UploadImportConnector([("scan.pdf", b"\x89PDF\xff\xfe", False)]))
        report = pipeline.run(triggered_by="clerk:test")
        self.assertEqual(report.docs_new, 0)
        self.assertIn("parsing service", str(report.errors))


if __name__ == "__main__":
    unittest.main()
