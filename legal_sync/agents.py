"""The eight specialised agents.

Each agent is a small, testable unit with an explicit permission set. They do
not call each other directly: the Supervisor (``pipeline.py``) passes work
between them, which is what makes the flow auditable and lets any single agent
be paused without stopping the rest.

"Agent" here means a bounded component with one responsibility — not an
open-ended autonomous model. Where a language model is useful (free-text
summarisation, unusual layouts) it is called *inside* an agent, on text that
has already been wrapped as untrusted data, and never for the fields a
deadline or a judgment depends on.
"""
import json

from . import policy
from .extraction import extract, missing_fields
from .matching import match
from .security import scan_for_injection
from .store import now
from .textutil import comparison_key


class AgentError(RuntimeError):
    pass


class Agent:
    key = "agent"
    permissions = ()

    def __init__(self, store):
        self.store = store

    # -- permission plumbing ---------------------------------------------
    def require(self, permission):
        if permission not in self.permissions:
            raise AgentError(f"{self.key} lacks permission '{permission}'")

    def enabled(self):
        row = self.store.one("SELECT enabled, paused_reason FROM agent_state WHERE agent = ?",
                             (self.key,))
        return bool(row and row["enabled"])

    def record(self, status, summary, sync_run_id=None):
        self.store.execute(
            "INSERT INTO agent_runs (agent, sync_run_id, started_at, finished_at, status, summary_json)"
            " VALUES (?,?,?,?,?,?)",
            (self.key, sync_run_id, now(), now(), status, json.dumps(summary, ensure_ascii=False)))
        self.store.execute(
            "UPDATE agent_state SET last_run_at = ?, last_status = ?, runs_total = runs_total + 1,"
            " errors_total = errors_total + ? WHERE agent = ?",
            (now(), status, 1 if status == "error" else 0, self.key))


# --------------------------------------------------------------------------
class CourtMonitorAgent(Agent):
    """Agent 01 — finds what is new on the authorised source."""

    key = "court_monitor"
    permissions = ("read:court",)

    def discover(self, connector, since=None, case_filter=None):
        self.require("read:court")
        refs = connector.list_updates(since=since, case_filter=case_filter)
        self.record("ok", {"refs": len(refs), "connector": connector.name})
        return refs


# --------------------------------------------------------------------------
class DocumentIntelligenceAgent(Agent):
    """Agent 02 — classify, OCR (when wired), extract with provenance."""

    key = "doc_intelligence"
    permissions = ("read:documents",)

    def process(self, text, ocr_applied=False):
        self.require("read:documents")
        result = extract(text, ocr_applied=ocr_applied)
        result_missing = missing_fields(
            result, policy.REQUIRED_BY_DOC_TYPE.get(result.doc_type, ()))
        self.record("ok", {"doc_type": result.doc_type, "fields": len(result.fields),
                           "missing": result_missing})
        return result, result_missing


# --------------------------------------------------------------------------
class CaseMatchingAgent(Agent):
    """Agent 03 — attach a document to the right case, or to nobody."""

    key = "case_matcher"
    permissions = ("read:cases",)

    def resolve(self, result):
        self.require("read:cases")
        extracted = {
            "case_number": result.value("case_number"),
            "case_year": result.value("case_year"),
            "court_name": result.value("court_name"),
            "plaintiffs": result.values("plaintiffs"),
            "defendants": result.values("defendants"),
        }
        cases = self.store.cases(only_sync_enabled=True)
        m = match(extracted, cases)
        self.record("ok", {"status": m.status, "case_id": m.case_id, "score": m.score})
        return m


# --------------------------------------------------------------------------
class DataSyncAgent(Agent):
    """Agent 04 — stage or apply field updates. Writes only allowed fields."""

    key = "data_sync"
    permissions = ("write:allowed_fields",)

    # Court fields that correspond to a column the firm's system already
    # holds. If the document merely repeats what the record says, there is
    # nothing to review — staging it would bury real changes in noise.
    MIRRORS_CASE_COLUMN = {
        "case_number": "case_number", "case_year": "case_year",
        "court_name": "court_name", "circuit": "circuit",
        "case_type": "case_type", "case_status": "status",
        "registration_date": "registration_date", "subject": "subject",
    }

    def apply_fields(self, case_id, document_id, result, match_status, quarantined=False):
        self.require("write:allowed_fields")
        applied, staged, skipped = [], [], []
        case_row = self.store.case(case_id) if case_id else None
        for field_name in sorted({f.field for f in result.fields}):
            best = result.best(field_name)
            if best is None:
                continue
            pol = policy.FIELD_POLICIES.get(field_name)
            if pol is None:
                skipped.append({"field": field_name, "reason": "no policy"})
                continue
            current = self.store.current_value(case_id, field_name) if case_id else None
            old = current["value"] if current else None
            if old is None and case_row:
                column = self.MIRRORS_CASE_COLUMN.get(field_name)
                if column and case_row.get(column):
                    old = case_row[column]
                    if comparison_key(old) == comparison_key(best.value):
                        skipped.append({"field": field_name,
                                        "reason": "Confirms the value already held by the firm"})
                        continue
            conflict = "Conflicting values" in (best.note or "")
            action, reason = policy.decide(
                field_name, best.confidence, old, best.value, match_status,
                needs_review=best.needs_review, conflict=conflict)
            if quarantined and action == "auto_apply":
                action, reason = "review", "Document quarantined by the Security agent"

            if action == "reject":
                skipped.append({"field": field_name, "reason": reason})
                continue
            if action == "auto_apply":
                fv_id = self.store.add_field_value(
                    case_id, field_name, best.value, "applied",
                    confidence=best.confidence, source_document_id=document_id,
                    source_page=best.page, source_span=f"{best.start}-{best.end}",
                    approved_by=f"agent:{self.key}", approved_at=now())
                self.store.audit(f"agent:{self.key}", "field.applied", "field_value", fv_id,
                                 {"case_id": case_id, "field": field_name, "old": old,
                                  "new": best.value, "confidence": best.confidence,
                                  "reason": reason})
                applied.append({"field": field_name, "value": best.value, "old": old})
                continue
            # review
            fv_id = self.store.add_field_value(
                case_id, field_name, best.value, "pending",
                confidence=best.confidence, source_document_id=document_id,
                source_page=best.page, source_span=f"{best.start}-{best.end}")
            pol_tier = pol.tier
            item_id = self.store.add_review_item(
                kind="field_change", case_id=case_id, document_id=document_id,
                field=field_name, old_value=old, new_value=best.value,
                confidence=best.confidence,
                severity="high" if pol_tier == policy.CRITICAL else "normal",
                reason=reason, field_value_id=fv_id,
                payload_json={"page": best.page, "span": [best.start, best.end],
                              "raw": best.raw, "note": best.note, "tier": pol_tier})
            self.store.audit(f"agent:{self.key}", "field.staged", "review_item", item_id,
                             {"case_id": case_id, "field": field_name, "reason": reason})
            staged.append({"field": field_name, "value": best.value, "reason": reason})
        self.record("ok", {"applied": len(applied), "staged": len(staged),
                           "skipped": len(skipped)})
        return applied, staged, skipped


# --------------------------------------------------------------------------
class DeadlineAgent(Agent):
    """Agent 05 — hearings and reminders.

    Records only dates stated explicitly in a document. Any date that would
    have to be *calculated* (an appeal window, a procedural deadline) is
    escalated to the responsible lawyer instead of being computed here.
    """

    key = "deadlines"
    permissions = ("write:hearings",)

    def screen_dates(self, case_id, result, document_id):
        """Escalate any hearing date that cannot be trusted as-is.

        A parsed Gregorian date is staged for approval by the Data Sync agent
        (hearing dates are a critical field). Anything else — a Hijri date, an
        ambiguous day/month order, an unrecognised format — is escalated here
        so a lawyer sets it, because guessing changes a legal deadline.
        """
        self.require("write:hearings")
        escalated = []
        for best in [f for f in result.fields if f.field == "next_hearing_date"]:
            if best.needs_review or not (best.value or "")[:4].isdigit():
                item = self.store.add_review_item(
                    kind="missing_data", case_id=case_id, document_id=document_id,
                    field="next_hearing_date", new_value=best.value,
                    confidence=best.confidence, severity="high",
                    reason="Hearing date needs lawyer confirmation: "
                           + (best.note or "unparsed date format"),
                    payload_json={"page": best.page, "raw": best.raw})
                escalated.append(item)
        self.record("ok", {"escalated": escalated})
        return escalated

    def confirm_hearing(self, case_id, hearing_date, hearing_time, document_id, approved_by):
        """Create the calendar entry for a hearing date a human approved."""
        self.require("write:hearings")
        hid = self.store.execute(
            "INSERT OR IGNORE INTO hearings (case_id, hearing_date, hearing_time, status,"
            " source_document_id, confirmed_by, created_at) VALUES (?,?,?,?,?,?,?)",
            (case_id, hearing_date, hearing_time, "scheduled", document_id,
             approved_by, now()))
        self.store.audit("agent:deadlines", "hearing.recorded", "hearing", hid,
                         {"case_id": case_id, "date": hearing_date,
                          "confirmed_by": approved_by})
        self.record("ok", {"hearing": hid, "date": hearing_date})
        return hid


# --------------------------------------------------------------------------
class QualityAssuranceAgent(Agent):
    """Agent 06 — completeness, conflicts, and an evidence-based confidence."""

    key = "quality"
    permissions = ("read:all",)

    def assess(self, result, missing, match_result, document_id, case_id):
        self.require("read:all")
        issues = []
        if missing:
            issues.append({"type": "missing_fields", "fields": missing})
            self.store.add_review_item(
                kind="missing_data", case_id=case_id, document_id=document_id,
                severity="normal",
                reason=f"Required fields absent for a {result.doc_type}: {', '.join(missing)}",
                payload_json={"missing": missing})
        conflicts = sorted({f.field for f in result.fields
                            if "Conflicting values" in (f.note or "")})
        if conflicts:
            issues.append({"type": "conflicts", "fields": conflicts})
        low = sorted({f.field for f in result.fields if f.confidence < 0.70})
        if low:
            issues.append({"type": "low_confidence", "fields": low})
        if result.doc_type == "unknown":
            issues.append({"type": "unclassified", "fields": []})
        scores = [f.confidence for f in result.fields] or [0.0]
        verdict = {
            "doc_confidence": round(sum(scores) / len(scores), 3),
            "min_field_confidence": round(min(scores), 3),
            "match_status": match_result.status,
            "issues": issues,
            "blocking": bool(conflicts) or result.doc_type == "unknown"
                        or match_result.needs_human,
        }
        self.record("ok", verdict)
        return verdict


# --------------------------------------------------------------------------
class SecurityComplianceAgent(Agent):
    """Agent 07 — treats document content as untrusted; can halt the run."""

    key = "security"
    permissions = ("halt:sync",)

    def screen(self, text, document_id=None, source_ref=None):
        findings = scan_for_injection(text)
        severity = "high" if findings else "low"
        quarantine = bool(findings)
        if findings:
            self.store.execute(
                "INSERT INTO security_events (at, kind, severity, document_id, detail_json, status)"
                " VALUES (?,?,?,?,?,?)",
                (now(), "prompt_injection", severity, document_id,
                 json.dumps({"source_ref": source_ref, "findings": findings},
                            ensure_ascii=False), "open"))
            self.store.audit("agent:security", "security.prompt_injection_detected",
                             "document", document_id,
                             {"codes": [f["code"] for f in findings], "source_ref": source_ref})
            self.store.notify(
                "security_alert",
                "Document contains AI-directed instructions — quarantined for review",
                body=f"{source_ref}: {', '.join(f['code'] for f in findings)}",
                severity="high")
        self.record("ok", {"findings": len(findings), "quarantine": quarantine})
        return {"quarantine": quarantine, "findings": findings, "severity": severity}

    def check_case_authorised(self, case_id):
        """Least privilege: sync only touches cases the firm marked in scope."""
        if case_id is None:
            return True
        row = self.store.one("SELECT sync_enabled FROM cases WHERE id = ?", (case_id,))
        if row and not row["sync_enabled"]:
            self.store.audit("agent:security", "security.unauthorised_case_blocked",
                             "case", case_id, {})
            return False
        return True


# --------------------------------------------------------------------------
class SupervisorAgent(Agent):
    """Agent 08 — orchestration, reporting, and the stop switch."""

    key = "supervisor"
    permissions = ("orchestrate",)

    def halt(self, sync_run_id, reason):
        self.store.execute("UPDATE sync_runs SET status = 'halted', finished_at = ? WHERE id = ?",
                           (now(), sync_run_id))
        self.store.audit("agent:supervisor", "sync.halted", "sync_run", sync_run_id,
                         {"reason": reason})
        self.store.notify("sync_halted", "Synchronisation halted", body=reason, severity="high")


def all_agents(store):
    return {a.key: a for a in (
        CourtMonitorAgent(store), DocumentIntelligenceAgent(store), CaseMatchingAgent(store),
        DataSyncAgent(store), DeadlineAgent(store), QualityAssuranceAgent(store),
        SecurityComplianceAgent(store), SupervisorAgent(store))}
