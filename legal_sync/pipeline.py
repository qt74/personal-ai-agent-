"""Synchronisation pipeline — the Supervisor's workflow.

One pass per document, in the order set out in the architecture:

    retrieve -> preserve original -> screen for injection -> classify/extract
    -> match case -> QA -> decide per field (apply | review) -> hearings
    -> audit -> notify

Idempotency: a document is identified by the SHA-256 of its original bytes.
Re-running a sync over the same documents produces no new records and no
duplicate review items, which is what makes "retry on failure" safe.
"""
import json
import time
from dataclasses import dataclass, field as dc_field

from . import policy
from .agents import all_agents
from .security import content_hash
from .store import now

MODE_AUTOMATIC = "automatic"
MODE_MANUAL = "manual"
MODE_CASE = "case"


@dataclass
class SyncReport:
    sync_run_id: int
    mode: str
    docs_seen: int = 0
    docs_new: int = 0
    docs_duplicate: int = 0
    fields_applied: int = 0
    fields_staged: int = 0
    items_for_review: int = 0
    hearings_recorded: int = 0
    quarantined: int = 0
    unmatched: int = 0
    errors: list = dc_field(default_factory=list)
    documents: list = dc_field(default_factory=list)
    duration_ms: int = 0
    status: str = "success"

    def as_dict(self):
        d = self.__dict__.copy()
        return d


class SyncPipeline:
    def __init__(self, store, connector, storage_dir=None):
        self.store = store
        self.connector = connector
        self.agents = all_agents(store)
        self.storage_dir = storage_dir

    # ------------------------------------------------------------------
    def run(self, mode=MODE_MANUAL, triggered_by="system", case_id=None, since=None):
        started = time.monotonic()
        scope = str(case_id) if case_id else None
        run_id = self.store.execute(
            "INSERT INTO sync_runs (mode, scope, status, triggered_by, started_at)"
            " VALUES (?,?,?,?,?)", (mode, scope, "running", triggered_by, now()))
        self.store.audit(triggered_by, "sync.started", "sync_run", run_id,
                         {"mode": mode, "connector": self.connector.name, "scope": scope})
        report = SyncReport(sync_run_id=run_id, mode=mode)

        case_filter = None
        if case_id:
            case = self.store.case(case_id)
            if not case:
                report.status = "failed"
                report.errors.append({"error": "case_not_found", "case_id": case_id})
                self._finish(report, started)
                return report
            case_filter = f"{case['case_number']}_{case['case_year']}"

        try:
            refs = self.agents["court_monitor"].discover(
                self.connector, since=since, case_filter=case_filter)
        except Exception as exc:                        # connector-level failure
            report.status = "failed"
            report.errors.append({"stage": "discover", "error": f"{type(exc).__name__}: {exc}"})
            self._finish(report, started)
            self.store.notify("sync_failed", "Synchronisation failed while contacting the source",
                              body=str(exc)[:400], severity="high")
            return report

        report.docs_seen = len(refs)
        for ref in refs:
            try:
                report.documents.append(self._process(ref, run_id, report))
            except Exception as exc:
                report.errors.append({"stage": "document", "source_ref": ref.source_ref,
                                      "error": f"{type(exc).__name__}: {exc}"})
                self.store.audit("agent:supervisor", "sync.document_failed", "document", None,
                                 {"source_ref": ref.source_ref, "error": str(exc)[:300]})

        if report.errors and report.docs_new == 0:
            report.status = "failed"
        elif report.errors:
            report.status = "partial"
        self._finish(report, started)
        self._notify_summary(report)
        return report

    # ------------------------------------------------------------------
    def _process(self, ref, run_id, report):
        raw, text, meta = self.connector.fetch(ref)
        digest = content_hash(raw)
        existing = self.store.document_by_hash(digest)
        if existing:
            report.docs_duplicate += 1
            return {"source_ref": ref.source_ref, "status": "duplicate",
                    "document_id": existing["id"], "content_hash": digest[:12]}

        # 1. Preserve the original before anything reads it.
        storage_path = self._preserve(digest, raw, ref)

        # 2. Screen content as untrusted data (Agent 07).
        screen = self.agents["security"].screen(text, document_id=None, source_ref=ref.source_ref)

        # 3. Classify + extract with provenance (Agent 02).
        result, missing = self.agents["doc_intelligence"].process(
            text, ocr_applied=bool(meta.get("ocr_applied")))

        # 4. Match to a case (Agent 03).
        m = self.agents["case_matcher"].resolve(result)
        if m.case_id and not self.agents["security"].check_case_authorised(m.case_id):
            m.status, m.case_id = "unmatched", None

        document_id = self.store.add_document(
            case_id=m.case_id, source_ref=ref.source_ref, title=ref.title,
            doc_type=result.doc_type, content_hash=digest, storage_path=storage_path,
            pages=result.pages, ocr_applied=1 if meta.get("ocr_applied") else 0,
            published_at=ref.published_at, sync_run_id=run_id)
        report.docs_new += 1
        self.store.execute(
            "INSERT INTO extractions (document_id, doc_type, doc_type_confidence, engine,"
            " payload_json, created_at) VALUES (?,?,?,?,?,?)",
            (document_id, result.doc_type, result.doc_type_confidence, "rules-v1",
             json.dumps(result.as_dict(), ensure_ascii=False), now()))
        self.store.audit("agent:supervisor", "document.ingested", "document", document_id,
                         {"source_ref": ref.source_ref, "doc_type": result.doc_type,
                          "hash": digest, "case_id": m.case_id})

        if screen["quarantine"]:
            report.quarantined += 1
            self.store.execute("UPDATE security_events SET document_id = ? WHERE document_id IS NULL"
                               " AND kind = 'prompt_injection'", (document_id,))

        # 5. Quality assessment (Agent 06).
        qa = self.agents["quality"].assess(result, missing, m, document_id, m.case_id)

        # 6. Unmatched / ambiguous documents never touch a case record.
        if m.case_id is None:
            report.unmatched += 1
            item = self.store.add_review_item(
                kind="case_match", document_id=document_id, severity="high",
                reason="; ".join(m.reasons)[:400], confidence=m.score,
                payload_json={"candidates": [c.__dict__ for c in m.candidates],
                              "extracted": {"case_number": result.value("case_number"),
                                            "case_year": result.value("case_year")}})
            report.items_for_review += 1
            self.store.notify("needs_review", "Document could not be matched to a case",
                              body=f"{ref.title}: {m.status}", severity="high")
            return {"source_ref": ref.source_ref, "status": m.status,
                    "document_id": document_id, "doc_type": result.doc_type,
                    "review_item": item, "qa": qa}

        # 7. Field decisions (Agent 04).
        applied, staged, skipped = self.agents["data_sync"].apply_fields(
            m.case_id, document_id, result, m.status, quarantined=screen["quarantine"])
        report.fields_applied += len(applied)
        report.fields_staged += len(staged)
        report.items_for_review += len(staged)

        # 8. Hearings (Agent 05). A hearing date is a critical field, so the
        # calendar entry is created when a human approves the staged value in
        # approve_review_item(). The Deadline agent runs here only to escalate
        # dates it cannot parse safely (Hijri, ambiguous) to the lawyer.
        if not screen["quarantine"]:
            self.agents["deadlines"].screen_dates(m.case_id, result, document_id)

        self._notify_document(m.case_id, result, applied, staged, ref)
        return {"source_ref": ref.source_ref, "status": "processed", "document_id": document_id,
                "case_id": m.case_id, "doc_type": result.doc_type,
                "match_score": m.score, "applied": applied, "staged": staged,
                "skipped": skipped, "qa": qa, "quarantined": screen["quarantine"]}

    # ------------------------------------------------------------------
    def _preserve(self, digest, raw, ref):
        """Write the original bytes read-only. Never modified, never deleted."""
        if not self.storage_dir:
            return None
        from pathlib import Path
        base = Path(self.storage_dir)
        base.mkdir(parents=True, exist_ok=True)
        path = base / f"{digest}.bin"
        if not path.exists():
            path.write_bytes(raw)
            path.chmod(0o440)
        return str(path)

    def _notify_document(self, case_id, result, applied, staged, ref):
        kinds = set()
        for entry in list(applied) + list(staged):
            pol = policy.FIELD_POLICIES.get(entry["field"])
            if pol and pol.notify:
                kinds.add(pol.notify)
        titles = {
            "hearing_scheduled": "Hearing date update awaiting approval",
            "judgment_issued": "Judgment published for this case",
            "fees_recorded": "Court fees recorded",
            "case_status_changed": "Case status changed",
        }
        for kind in sorted(kinds):
            self.store.notify(kind, titles.get(kind, kind), case_id=case_id,
                              body=f"Source: {ref.title}", severity="normal")

    def _notify_summary(self, report):
        if report.status in ("failed", "partial"):
            self.store.notify("sync_failed", f"Synchronisation {report.status}",
                              body=f"{len(report.errors)} error(s) in run #{report.sync_run_id}",
                              severity="high")

    def _finish(self, report, started):
        report.duration_ms = int((time.monotonic() - started) * 1000)
        self.store.execute(
            "UPDATE sync_runs SET status=?, finished_at=?, duration_ms=?, docs_seen=?, docs_new=?,"
            " docs_duplicate=?, fields_proposed=?, fields_applied=?, items_for_review=?,"
            " errors_json=? WHERE id=?",
            (report.status, now(), report.duration_ms, report.docs_seen, report.docs_new,
             report.docs_duplicate, report.fields_staged + report.fields_applied,
             report.fields_applied, report.items_for_review,
             json.dumps(report.errors, ensure_ascii=False) if report.errors else None,
             report.sync_run_id))
        self.store.audit("agent:supervisor", "sync.finished", "sync_run", report.sync_run_id,
                         {"status": report.status, "docs_new": report.docs_new,
                          "applied": report.fields_applied, "staged": report.fields_staged,
                          "duration_ms": report.duration_ms})
        self.store.execute(
            "INSERT INTO time_measurements (at, kind, seconds, recorded_by, note)"
            " VALUES (?,?,?,?,?)",
            (now(), "automated_run", report.duration_ms / 1000.0, "system",
             f"run #{report.sync_run_id}: {report.docs_new} new document(s)"))


# --------------------------------------------------------------------------
# Human review actions
# --------------------------------------------------------------------------
def approve_review_item(store, item_id, user, note=None, edited_value=None):
    """Approve a staged change. This is the only path by which a critical
    field (hearing date, judgment, fees) becomes the current value."""
    item = store.one("SELECT * FROM review_items WHERE id = ?", (item_id,))
    if not item:
        raise ValueError("review item not found")
    if item["status"] != "open":
        raise ValueError(f"review item already {item['status']}")

    applied_value = edited_value if edited_value is not None else item["new_value"]
    fv_id = None
    if item["kind"] == "field_change" and item["case_id"] and item["field"]:
        fv_id = store.add_field_value(
            item["case_id"], item["field"], applied_value, "applied",
            confidence=item["confidence"], source_document_id=item["document_id"],
            source_page=(json.loads(item["payload_json"] or "{}") or {}).get("page"),
            origin="court_sync" if edited_value is None else "human_edit",
            approved_by=user, approved_at=now())
        if item["field_value_id"]:
            store.execute("UPDATE field_values SET status='superseded' WHERE id = ? AND status='pending'",
                          (item["field_value_id"],))
        # A confirmed hearing date becomes a calendar entry.
        if item["field"] == "next_hearing_date" and applied_value:
            from .agents import DeadlineAgent
            time_row = store.current_value(item["case_id"], "hearing_time")
            DeadlineAgent(store).confirm_hearing(
                item["case_id"], applied_value,
                time_row["value"] if time_row else None, item["document_id"], user)
    store.execute(
        "UPDATE review_items SET status='approved', resolved_at=?, resolved_by=?,"
        " resolution_note=? WHERE id = ?", (now(), user, note, item_id))
    store.audit(user, "review.approved", "review_item", item_id,
                {"field": item["field"], "value": applied_value,
                 "edited": edited_value is not None, "field_value_id": fv_id})
    return {"item_id": item_id, "field_value_id": fv_id, "value": applied_value}


def reject_review_item(store, item_id, user, note=None):
    item = store.one("SELECT * FROM review_items WHERE id = ?", (item_id,))
    if not item:
        raise ValueError("review item not found")
    if item["status"] != "open":
        raise ValueError(f"review item already {item['status']}")
    if item["field_value_id"]:
        store.execute("UPDATE field_values SET status='rejected' WHERE id = ?",
                      (item["field_value_id"],))
    store.execute("UPDATE review_items SET status='rejected', resolved_at=?, resolved_by=?,"
                  " resolution_note=? WHERE id = ?", (now(), user, note, item_id))
    store.audit(user, "review.rejected", "review_item", item_id,
                {"field": item["field"], "value": item["new_value"]})
    return {"item_id": item_id, "status": "rejected"}


def rollback_field(store, case_id, field, user, note=None):
    """Restore the previous applied value of a field (undo a sync update)."""
    current = store.current_value(case_id, field)
    if not current:
        raise ValueError("no applied value to roll back")
    previous = store.one(
        "SELECT * FROM field_values WHERE case_id = ? AND field = ? AND status = 'superseded'"
        " ORDER BY version DESC LIMIT 1", (case_id, field))
    restored = previous["value"] if previous else None
    fv_id = store.add_field_value(case_id, field, restored, "applied",
                                  confidence=None, origin="rollback",
                                  approved_by=user, approved_at=now())
    store.execute("UPDATE field_values SET status='superseded' WHERE id = ?", (current["id"],))
    store.audit(user, "field.rolled_back", "field_value", fv_id,
                {"case_id": case_id, "field": field, "from": current["value"],
                 "to": restored, "note": note})
    return {"field": field, "restored_value": restored, "field_value_id": fv_id}
