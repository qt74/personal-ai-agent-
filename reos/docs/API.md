# HTTP API

The UI is server-rendered; mutations are HTML form posts to route handlers that answer with a `303`
redirect carrying `?ok=` or `?error=`. JSON/CSV are returned where noted. All endpoints are same-origin.

## Conventions

| Topic | Rule |
|---|---|
| Authentication | `reos_session` cookie (HttpOnly, SameSite=Lax, Secure in production), opaque 256-bit token; the server stores only its SHA-256 |
| CSRF | Every `POST` checks that `Origin` matches `Host`; mismatches are refused |
| Authorisation | Each handler calls `requirePermission(profile, code, legalEntityId)` against the **record's** legal entity, not a client-supplied one |
| Isolation | All data access runs inside an RLS-scoped transaction for the caller's organisation |
| Validation | `zod` schemas; amounts must match `^\d+(\.\d{1,2})?$`; dates cannot be in the future where that would be meaningless |
| Errors (JSON endpoints) | `401` unauthenticated, `403` forbidden, `422` validation (`{ error, issues }`), `500` generic message (details only in server logs) |
| Audit | Every mutation writes an `audit_log` row (actor, action, subject, before/after, IP); credential-like keys are redacted |

## Endpoints

### Authentication

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/auth/login` | `email`, `password` | Same response for unknown user and wrong password. Account lockout after 5 failures for 15 min; additionally 20 failed attempts per client IP per 15 min. Redirects to `/login/mfa` if MFA is enrolled |
| POST | `/api/auth/mfa` | `code` | TOTP (±1 step). Marks the session MFA-satisfied |
| POST | `/api/auth/logout` | — | Revokes the session server-side |
| POST | `/api/locale` | `locale` = `en`\|`ar` | Sets the language cookie |

### Leasing and documents

| Method | Path | Permission | Body / notes |
|---|---|---|---|
| POST | `/api/leases` | `lease.write` (unit's entity) | Unit, tenant, dates, rent, frequency, escalation (bp), deposit, cheque details. Generates the schedule; activation posts receivable/income and deposit entries |
| POST | `/api/documents` | `document.upload` | Multipart, ≤ 25 MB, PDF/PNG/JPEG/WebP verified by content sniffing. A new upload for the same subject creates a new version; the previous original is kept unchanged. `extraction_status = pending` (AI extraction not built) |
| GET | `/api/documents/{id}` | `document.read` | Streams the stored original (`inline`, sanitised filename, `nosniff`); only content-sniffed PDF/image types are ever stored |

### Collections and banking

| Method | Path | Permission | Body / notes |
|---|---|---|---|
| POST | `/api/receipts` | `finance.receipt.record` | `rent_charge_id`, `method`, `amount`, `received_on`, `receipt_no`, optional `cheque_number`, `bank_account_id`, `notes`. Caller is recorded as collector. Excess over the charge goes to suspense |
| POST | `/api/deposits` | `finance.deposit.record` | `receipt_ids[]`, `bank_account_id`, `deposited_on`, `deposit_ref`. All receipts must belong to the bank account's legal entity |
| POST | `/api/bank/import` | `finance.bank.import` | Multipart CSV ≤ 10 MB + `bank_account_id`. Accepts `amount` or `credit`/`debit` columns, ISO or dd/mm/yyyy dates. Unreadable rows are reported, not guessed. Re-imported rows are skipped. The file is kept as a document |
| POST | `/api/bank/match` | `finance.bank.match` | `bank_transaction_id`, `action` = `confirm` \| `reject` \| `suspense` \| `ignore`, optional `match_id`. `suspense` posts Dr Bank / Cr Suspense |

### Reconciliation

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/reconciliation?from=YYYY-MM-DD&to=YYYY-MM-DD[&entity=uuid]` | `finance.read` | JSON result: stage totals, buckets with evidence and counts, unexplained residual, data-quality notes |
| GET | same `&format=csv` | `finance.read` + `report.export` | CSV of the waterfall. Cells beginning with `= + - @` are neutralised against formula injection |
| GET | `/api/reconciliation?export=receipts` | `finance.read` + `report.export` | Receipt register CSV |
| POST | `/api/reconciliation` | `finance.reconcile` | Saves the current result as a dated, attributed `reconciliation_run` |

### Operations

| Method | Path | Permission | Body |
|---|---|---|---|
| POST | `/api/maintenance` | `maintenance.write` (unit's entity) | `unit_id`, `title`, `category`, `priority`, `channel`, `description`. SLA due time is set from priority |

### Public

| Method | Path | Notes |
|---|---|---|
| POST | `/api/public/enquiry` | `listing_id`, `name`, `email`/`phone`, `message`, `lang`; hidden honeypot field. 5 per IP per 10 min. Stored against the listing's organisation only |
| GET | `/api/health` | `{ status, db, latencyMs, pool }`, `503` if the database is unreachable. Exposes no data |
| GET | `/sitemap.xml`, `/robots.txt` | Published listings in both languages; private routes disallowed |

## Pages

Private (session required): `/dashboard`, `/properties`, `/properties/{id}`, `/leases`, `/leases/{id}`,
`/leases/new`, `/finance`, `/finance/receipts/new`, `/finance/reconciliation`, `/finance/bank`,
`/maintenance`, `/maintenance/new`, `/listings`, `/alerts`, `/audit`. Lists accept `?page=` (50 rows per page).

Public: `/rent`, `/rent/{slug}`, `/ar/rent`, `/ar/rent/{slug}`, `/login`.

## Not provided yet

A versioned external REST API with API keys or OAuth for third parties, webhooks, and a tenant portal API.
They are listed in ROADMAP.md. No endpoint moves money, signs contracts or sends messages.
