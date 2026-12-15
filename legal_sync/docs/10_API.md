# API reference

Base URL: `http://127.0.0.1:8808`. All bodies and responses are JSON (UTF-8).

**Authentication.** `Authorization: Bearer <token>`, where tokens come from
`LEGAL_SYNC_TOKENS` (`token:role:name`). With no tokens configured the server runs in local
dev mode and treats every request as `admin`, binding to localhost only.

**Roles.** `viewer` < `clerk` < `lawyer` < `admin`. See [04_SECURITY.md](04_SECURITY.md) §4.

## Read

| Method | Path | Role | Returns |
|---|---|---|---|
| GET | `/api/overview` | viewer | KPIs, agent states, upcoming hearings, measured timings |
| GET | `/api/cases` | viewer | Cases with document and open-review counts |
| GET | `/api/cases/{id}` | viewer | Current values with provenance, full history, documents, hearings, audit |
| GET | `/api/documents/{id}` | viewer | Document record plus its full extraction payload |
| GET | `/api/reviews` | viewer | Open review items, most severe first |
| GET | `/api/sync/runs` | viewer | Last 25 synchronisation runs |
| GET | `/api/agents` | viewer | The eight agents with state and counters |
| GET | `/api/audit?limit=N` | viewer | Audit entries, newest first (max 500) |
| GET | `/api/notifications` | viewer | Queued notifications |
| GET | `/api/security` | viewer | Security events and the hard boundaries |
| GET | `/api/policy` | viewer | Field policy table and boundaries |
| GET | `/api/accuracy` | viewer | Measured accuracy **with its scope caveat** |

## Write

| Method | Path | Role | Body |
|---|---|---|---|
| POST | `/api/sync` | clerk | `{"mode":"manual\|automatic\|case","case_id":N}` |
| POST | `/api/import` | clerk | `{"documents":[{"name":"x.txt","text":"…","ocr":false}]}` |
| POST | `/api/reviews/{id}/approve` | clerk / **lawyer** for critical | `{"note":"…","value":"optional corrected value"}` |
| POST | `/api/reviews/{id}/reject` | clerk / **lawyer** for critical | `{"note":"…"}` |
| POST | `/api/rollback` | lawyer | `{"case_id":N,"field":"circuit","note":"…"}` |
| POST | `/api/agents/{key}/pause\|resume` | admin | `{"reason":"…"}` |
| POST | `/api/measure` | viewer | `{"kind":"manual_baseline","case_id":N,"seconds":540,"note":"…"}` |
| POST | `/api/seed` | admin | `{}` — loads synthetic cases (development) |

## Examples

```bash
# Sync everything available from the configured connector
curl -X POST localhost:8808/api/sync -H 'Content-Type: application/json' \
     -d '{"mode":"manual"}'

# Import documents an employee already downloaded (needs no court access)
curl -X POST localhost:8808/api/import -H 'Content-Type: application/json' \
     -d '{"documents":[{"name":"notice.txt","text":"إشعار بموعد جلسة\nرقم القضية: 412 لسنة 2025\nموعد الجلسة القادمة: 03/02/2026"}]}'

# Approve a staged hearing date — this is what creates the calendar entry
curl -X POST localhost:8808/api/reviews/7/approve -H 'Content-Type: application/json' \
     -d '{"note":"confirmed against the notice"}'

# Approve with a correction
curl -X POST localhost:8808/api/reviews/9/approve -H 'Content-Type: application/json' \
     -d '{"value":"24500.00","note":"amount re-read from page 2"}'
```

## Response shapes

**Sync report**

```json
{"sync_run_id": 3, "mode": "manual", "status": "success",
 "docs_seen": 10, "docs_new": 10, "docs_duplicate": 0,
 "fields_applied": 8, "fields_staged": 38, "items_for_review": 39,
 "unmatched": 1, "quarantined": 1, "errors": [], "duration_ms": 21,
 "documents": [{"source_ref": "...", "status": "processed", "document_id": 1,
                "case_id": 1, "doc_type": "lawsuit_registration", "match_score": 1.0,
                "applied": [...], "staged": [...], "qa": {...}}]}
```

**An extracted field** (inside `/api/documents/{id}`)

```json
{"field": "next_hearing_date", "value": "2025-11-09", "raw": "موعد الجلسة القادمة: الأحد الموافق 09/11/2025",
 "page": 1, "start": 142, "end": 176, "confidence": 0.93,
 "rule": "next_hearing_date:12", "needs_review": false, "note": ""}
```

`page`, `start` and `end` index into the **original** document text, which is what makes
every value traceable back to the court's own words.

## Errors

| Code | Meaning |
|---|---|
| 400 | Malformed body, or a required argument is missing |
| 401 | No valid token |
| 403 | The role may not perform this action |
| 404 | No such route or record |
| 500 | Unexpected error (logged server-side; no detail is returned) |
