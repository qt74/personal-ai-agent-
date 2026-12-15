#!/usr/bin/env python3
"""Legal Sync AI — integration-layer API and dashboard (standard library only).

Run:
    python3 -m legal_sync.server                 # http://127.0.0.1:8808

Environment:
    LEGAL_SYNC_DB      sqlite path (default legal_sync.db)
    LEGAL_SYNC_HOST    bind host (default 127.0.0.1 — keep it local)
    LEGAL_SYNC_PORT    port (default 8808)
    LEGAL_SYNC_TOKENS  "token:role:name" entries, comma separated.
                       Roles: admin | lawyer | clerk | viewer.
                       With none set the server runs in LOCAL DEV MODE: it
                       binds to localhost only and every request is treated as
                       an 'admin' named dev-local. Never deploy without tokens
                       — production uses the firm's SSO (see docs/SECURITY.md).
    LEGAL_SYNC_STORAGE directory for preserved original documents
"""
import json
import os
import re
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

from . import policy
from .connectors import SyntheticCourtConnector, UploadImportConnector
from .evaluate import run as run_evaluation
from .pipeline import (SyncPipeline, approve_review_item, reject_review_item,
                       rollback_field, MODE_AUTOMATIC, MODE_CASE, MODE_MANUAL)
from .seed import seed
from .store import Store, AGENTS, now

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"

ROLE_RANK = {"viewer": 0, "clerk": 1, "lawyer": 2, "admin": 3}
# Minimum role per action. Approving a court update is a legal act: a clerk may
# run a sync, only a lawyer may approve a critical field or roll one back.
REQUIRED_ROLE = {
    "read": "viewer",
    "sync": "clerk",
    "review_routine": "clerk",
    "review_critical": "lawyer",
    "rollback": "lawyer",
    "agent_control": "admin",
}


class Principal:
    def __init__(self, name, role):
        self.name = name
        self.role = role

    def can(self, action):
        need = REQUIRED_ROLE.get(action, "admin")
        return ROLE_RANK.get(self.role, -1) >= ROLE_RANK[need]


def load_tokens():
    raw = os.environ.get("LEGAL_SYNC_TOKENS", "").strip()
    tokens = {}
    for entry in filter(None, (e.strip() for e in raw.split(","))):
        parts = entry.split(":")
        if len(parts) >= 3 and parts[1] in ROLE_RANK:
            tokens[parts[0]] = Principal(":".join(parts[2:]), parts[1])
    return tokens


class Api:
    """Request handling, kept out of the HTTP plumbing so it is unit-testable."""

    def __init__(self, store, connector=None, storage_dir=None):
        self.store = store
        self.connector = connector or SyntheticCourtConnector()
        self.storage_dir = storage_dir
        self.tokens = load_tokens()
        self.dev_mode = not self.tokens

    # -- auth -------------------------------------------------------------
    def principal(self, headers):
        if self.dev_mode:
            return Principal("dev-local", "admin")
        auth = (headers.get("Authorization") or "").strip()
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
        return self.tokens.get(token)

    # -- routing ----------------------------------------------------------
    def handle(self, method, path, query, body, headers):
        who = self.principal(headers)
        if who is None:
            return 401, {"error": "authentication required"}
        route = (method, path)

        if method == "GET":
            if path == "/api/overview":
                return 200, self.overview()
            if path == "/api/cases":
                return 200, {"cases": self.cases()}
            if m := re.fullmatch(r"/api/cases/(\d+)", path):
                return self.case_detail(int(m.group(1)))
            if path == "/api/reviews":
                return 200, {"items": self.store.open_reviews()}
            if path == "/api/sync/runs":
                return 200, {"runs": self.store.query(
                    "SELECT * FROM sync_runs ORDER BY id DESC LIMIT 25")}
            if path == "/api/agents":
                return 200, {"agents": self.agents()}
            if path == "/api/audit":
                limit = int((query.get("limit") or ["100"])[0])
                return 200, {"entries": self.store.query(
                    "SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", (min(limit, 500),))}
            if path == "/api/notifications":
                return 200, {"notifications": self.store.query(
                    "SELECT * FROM notifications ORDER BY id DESC LIMIT 50")}
            if path == "/api/security":
                return 200, {"events": self.store.query(
                    "SELECT * FROM security_events ORDER BY id DESC LIMIT 50"),
                    "boundaries": policy.FORBIDDEN_ACTIONS}
            if path == "/api/accuracy":
                return 200, {"measured": run_evaluation()["summary"],
                             "scope": "synthetic fixture set authored with the extractor; "
                                      "not a production accuracy figure"}
            if path == "/api/policy":
                return 200, {"fields": [p.as_dict() for p in policy.FIELD_POLICIES.values()],
                             "boundaries": policy.FORBIDDEN_ACTIONS}
            if m := re.fullmatch(r"/api/documents/(\d+)", path):
                return self.document_detail(int(m.group(1)))

        if method == "POST":
            if path == "/api/sync":
                if not who.can("sync"):
                    return 403, {"error": f"role '{who.role}' may not run a sync"}
                return self.sync(body, who)
            if m := re.fullmatch(r"/api/reviews/(\d+)/(approve|reject)", path):
                return self.resolve_review(int(m.group(1)), m.group(2), body, who)
            if path == "/api/rollback":
                if not who.can("rollback"):
                    return 403, {"error": f"role '{who.role}' may not roll back a field"}
                try:
                    return 200, rollback_field(self.store, int(body["case_id"]), body["field"],
                                               who.name, body.get("note"))
                except (KeyError, ValueError) as exc:
                    return 400, {"error": str(exc)}
            if m := re.fullmatch(r"/api/agents/([a-z_]+)/(pause|resume)", path):
                if not who.can("agent_control"):
                    return 403, {"error": f"role '{who.role}' may not control agents"}
                return self.set_agent(m.group(1), m.group(2) == "resume",
                                      body.get("reason"), who)
            if path == "/api/import":
                if not who.can("sync"):
                    return 403, {"error": f"role '{who.role}' may not import documents"}
                return self.bulk_import(body, who)
            if path == "/api/seed":
                if not who.can("agent_control"):
                    return 403, {"error": "admin only"}
                ids = seed(self.store)
                return 200, {"seeded": len(ids), "case_ids": ids}
            if path == "/api/measure":
                # Record a real observed duration (manual baseline or otherwise).
                try:
                    self.store.execute(
                        "INSERT INTO time_measurements (at, kind, case_id, seconds, recorded_by, note)"
                        " VALUES (?,?,?,?,?,?)",
                        (now(), body.get("kind", "manual_baseline"), body.get("case_id"),
                         float(body["seconds"]), who.name, body.get("note")))
                except (KeyError, ValueError, TypeError) as exc:
                    return 400, {"error": f"seconds required: {exc}"}
                return 200, {"recorded": True}

        return 404, {"error": f"no route for {route[0]} {route[1]}"}

    # -- handlers ---------------------------------------------------------
    def overview(self):
        q = self.store.one
        cases_total = q("SELECT COUNT(*) c FROM cases")["c"]
        in_scope = q("SELECT COUNT(*) c FROM cases WHERE sync_enabled = 1")["c"]
        last_run = q("SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1")
        auto = q("SELECT COUNT(*) c FROM field_values WHERE status='applied'"
                 " AND approved_by LIKE 'agent:%'")["c"]
        human = q("SELECT COUNT(*) c FROM field_values WHERE status='applied'"
                  " AND approved_by NOT LIKE 'agent:%' AND approved_by IS NOT NULL")["c"]
        return {
            "generated_at": now(),
            "data_source": self.store.setting("data_source", "unknown"),
            "connector": {"name": self.connector.name, "mode": self.connector.mode},
            "dev_mode": self.dev_mode,
            "cases": {"total": cases_total, "in_scope": in_scope,
                      "out_of_scope": cases_total - in_scope},
            "documents": {
                "total": q("SELECT COUNT(*) c FROM documents")["c"],
                "by_type": self.store.query(
                    "SELECT doc_type, COUNT(*) c FROM documents GROUP BY doc_type ORDER BY c DESC"),
            },
            "updates": {"auto_applied": auto, "human_approved": human,
                        "pending_review": q("SELECT COUNT(*) c FROM review_items"
                                            " WHERE status='open'")["c"]},
            "reviews_by_kind": self.store.query(
                "SELECT kind, COUNT(*) c FROM review_items WHERE status='open' GROUP BY kind"),
            "hearings_upcoming": self.store.query(
                "SELECT h.*, c.case_number, c.case_year FROM hearings h JOIN cases c ON c.id=h.case_id"
                " WHERE h.status='scheduled' ORDER BY h.hearing_date LIMIT 10"),
            "fees_recorded": self.store.query(
                "SELECT c.case_number, c.case_year, f.value FROM field_values f"
                " JOIN cases c ON c.id=f.case_id WHERE f.field='court_fees' AND f.status='applied'"),
            "security_open": q("SELECT COUNT(*) c FROM security_events WHERE status='open'")["c"],
            "last_sync": last_run,
            "sync_success_rate": self.sync_success_rate(),
            "time": self.time_metrics(),
            "agents": self.agents(),
        }

    def sync_success_rate(self):
        rows = self.store.query("SELECT status, COUNT(*) c FROM sync_runs GROUP BY status")
        total = sum(r["c"] for r in rows)
        ok = sum(r["c"] for r in rows if r["status"] == "success")
        return {"runs": total, "success": ok,
                "rate": round(ok / total, 4) if total else None,
                "by_status": rows}

    def time_metrics(self):
        """Measured only. Returns nulls (not estimates) when no baseline exists."""
        base = self.store.one(
            "SELECT AVG(seconds) a, COUNT(*) c FROM time_measurements"
            " WHERE kind='manual_baseline' AND recorded_by <> 'placeholder'")
        autom = self.store.one(
            "SELECT AVG(seconds) a, COUNT(*) c FROM time_measurements WHERE kind='automated_run'")
        out = {"manual_baseline_samples": base["c"], "automated_samples": autom["c"],
               "manual_avg_seconds": round(base["a"], 2) if base["a"] else None,
               "automated_avg_seconds": round(autom["a"], 3) if autom["a"] else None,
               "time_saved_per_case_seconds": None, "basis": None}
        if base["c"] and base["a"] and autom["a"] is not None:
            out["time_saved_per_case_seconds"] = round(base["a"] - autom["a"], 2)
            out["basis"] = f"{base['c']} manual baseline sample(s) vs {autom['c']} automated run(s)"
        else:
            out["basis"] = ("No manual baseline recorded yet — time saved cannot be "
                            "calculated and is deliberately not estimated")
        return out

    def cases(self):
        rows = self.store.cases()
        for r in rows:
            r["open_reviews"] = self.store.one(
                "SELECT COUNT(*) c FROM review_items WHERE case_id=? AND status='open'",
                (r["id"],))["c"]
            r["documents"] = self.store.one(
                "SELECT COUNT(*) c FROM documents WHERE case_id=?", (r["id"],))["c"]
            nxt = self.store.one(
                "SELECT hearing_date FROM hearings WHERE case_id=? AND status='scheduled'"
                " ORDER BY hearing_date LIMIT 1", (r["id"],))
            r["next_hearing"] = nxt["hearing_date"] if nxt else None
        return rows

    def case_detail(self, case_id):
        case = self.store.case(case_id)
        if not case:
            return 404, {"error": "case not found"}
        fields = self.store.query(
            "SELECT f.*, d.title AS source_title FROM field_values f"
            " LEFT JOIN documents d ON d.id = f.source_document_id"
            " WHERE f.case_id=? ORDER BY f.field, f.version DESC", (case_id,))
        return 200, {
            "case": case,
            "current": {f["field"]: f for f in fields if f["status"] == "applied"},
            "history": fields,
            "documents": self.store.query(
                "SELECT * FROM documents WHERE case_id=? ORDER BY id DESC", (case_id,)),
            "hearings": self.store.query(
                "SELECT * FROM hearings WHERE case_id=? ORDER BY hearing_date", (case_id,)),
            "reviews": self.store.query(
                "SELECT * FROM review_items WHERE case_id=? ORDER BY id DESC", (case_id,)),
            "audit": self.store.query(
                "SELECT * FROM audit_log WHERE entity='case' AND entity_id=?"
                " ORDER BY id DESC LIMIT 50", (str(case_id),)),
        }

    def document_detail(self, document_id):
        doc = self.store.one("SELECT * FROM documents WHERE id=?", (document_id,))
        if not doc:
            return 404, {"error": "document not found"}
        ext = self.store.one(
            "SELECT * FROM extractions WHERE document_id=? ORDER BY id DESC LIMIT 1",
            (document_id,))
        payload = json.loads(ext["payload_json"]) if ext else None
        return 200, {"document": doc, "extraction": payload}

    def sync(self, body, who):
        mode = body.get("mode", MODE_MANUAL)
        if mode not in (MODE_MANUAL, MODE_AUTOMATIC, MODE_CASE):
            return 400, {"error": f"unknown mode '{mode}'"}
        case_id = body.get("case_id")
        if mode == MODE_CASE and not case_id:
            return 400, {"error": "case_id required for mode 'case'"}
        pipeline = SyncPipeline(self.store, self.connector, storage_dir=self.storage_dir)
        report = pipeline.run(mode=mode, triggered_by=f"user:{who.name}",
                              case_id=int(case_id) if case_id else None)
        return 200, report.as_dict()

    def bulk_import(self, body, who):
        """Option D: documents the employee already downloaded, as text."""
        uploads = []
        for item in body.get("documents", []):
            name = item.get("name") or "upload.txt"
            text = item.get("text")
            if not text:
                return 400, {"error": f"document '{name}' has no text"}
            uploads.append((name, text.encode("utf-8"), bool(item.get("ocr"))))
        if not uploads:
            return 400, {"error": "no documents supplied"}
        pipeline = SyncPipeline(self.store, UploadImportConnector(uploads),
                                storage_dir=self.storage_dir)
        report = pipeline.run(mode=MODE_MANUAL, triggered_by=f"user:{who.name}")
        return 200, report.as_dict()

    def resolve_review(self, item_id, action, body, who):
        item = self.store.one("SELECT * FROM review_items WHERE id=?", (item_id,))
        if not item:
            return 404, {"error": "review item not found"}
        pol = policy.FIELD_POLICIES.get(item["field"] or "")
        needed = "review_critical" if (
            item["severity"] in ("high", "critical")
            or (pol and pol.requires_approval)) else "review_routine"
        if not who.can(needed):
            return 403, {"error": f"role '{who.role}' may not {action} this item "
                                  f"(requires {REQUIRED_ROLE[needed]})"}
        try:
            if action == "approve":
                return 200, approve_review_item(self.store, item_id, who.name,
                                                body.get("note"), body.get("value"))
            return 200, reject_review_item(self.store, item_id, who.name, body.get("note"))
        except ValueError as exc:
            return 400, {"error": str(exc)}

    def agents(self):
        meta = {k: (en, ar, perm) for k, en, ar, perm in AGENTS}
        rows = self.store.query("SELECT * FROM agent_state")
        out = []
        for r in rows:
            en, ar, perm = meta.get(r["agent"], (r["agent"], r["agent"], ""))
            out.append({**r, "en_name": en, "ar_name": ar, "permission": perm})
        order = [k for k, *_ in AGENTS]
        out.sort(key=lambda a: order.index(a["agent"]) if a["agent"] in order else 99)
        return out

    def set_agent(self, key, enable, reason, who):
        if not self.store.one("SELECT 1 FROM agent_state WHERE agent=?", (key,)):
            return 404, {"error": "unknown agent"}
        self.store.execute("UPDATE agent_state SET enabled=?, paused_reason=? WHERE agent=?",
                           (1 if enable else 0, None if enable else (reason or "paused by admin"), key))
        self.store.audit(who.name, "agent.resumed" if enable else "agent.paused",
                         "agent", key, {"reason": reason})
        return 200, {"agent": key, "enabled": enable}


# --------------------------------------------------------------------------
def make_handler(api):
    class Handler(BaseHTTPRequestHandler):
        server_version = "LegalSync/0.1"

        def log_message(self, fmt, *args):
            print(f"[{now()}] {self.address_string()} {fmt % args}")

        def _send(self, code, payload, content_type="application/json; charset=utf-8"):
            if isinstance(payload, (dict, list)):
                data = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
            elif isinstance(payload, bytes):
                data = payload
            else:
                data = str(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy",
                             "default-src 'self'; style-src 'self'; script-src 'self'")
            self.end_headers()
            self.wfile.write(data)

        def _static(self, path):
            name = "index.html" if path in ("/", "") else path.lstrip("/")
            target = (STATIC / name).resolve()
            if not str(target).startswith(str(STATIC.resolve())) or not target.is_file():
                return self._send(404, {"error": "not found"})
            types = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
                     ".js": "application/javascript; charset=utf-8"}
            self._send(200, target.read_bytes(),
                       types.get(target.suffix, "application/octet-stream"))

        def do_GET(self):
            u = urlparse(self.path)
            if not u.path.startswith("/api/"):
                return self._static(u.path)
            try:
                code, payload = api.handle("GET", u.path, parse_qs(u.query), {}, self.headers)
            except Exception:
                traceback.print_exc()
                code, payload = 500, {"error": "internal error"}
            self._send(code, payload)

        def do_POST(self):
            u = urlparse(self.path)
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b""
            try:
                body = json.loads(raw.decode("utf-8")) if raw else {}
            except json.JSONDecodeError:
                return self._send(400, {"error": "invalid JSON body"})
            if not isinstance(body, dict):
                return self._send(400, {"error": "body must be a JSON object"})
            try:
                code, payload = api.handle("POST", u.path, parse_qs(u.query), body, self.headers)
            except Exception:
                traceback.print_exc()
                code, payload = 500, {"error": "internal error"}
            self._send(code, payload)

    return Handler


def main():
    db = os.environ.get("LEGAL_SYNC_DB", "legal_sync.db")
    host = os.environ.get("LEGAL_SYNC_HOST", "127.0.0.1")
    port = int(os.environ.get("LEGAL_SYNC_PORT", "8808"))
    storage = os.environ.get("LEGAL_SYNC_STORAGE")
    store = Store(db)
    api = Api(store, storage_dir=storage)
    if api.dev_mode and host not in ("127.0.0.1", "localhost", "::1"):
        raise SystemExit("Refusing to bind a non-local host without LEGAL_SYNC_TOKENS set.")
    if api.dev_mode:
        print("LOCAL DEV MODE: no tokens configured, every request is 'admin'. "
              "Do not expose this port.")
    print(f"Legal Sync AI on http://{host}:{port}  (db: {db}, connector: {api.connector.name})")
    ThreadingHTTPServer((host, port), make_handler(api)).serve_forever()


if __name__ == "__main__":
    main()
