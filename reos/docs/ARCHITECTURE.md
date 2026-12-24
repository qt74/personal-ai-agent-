# Architecture

## Principles

1. **Financial accuracy first.** Money is never a float. Every financial state change is a balanced journal entry; the database rejects anything else.
2. **Claims vs evidence.** "Collected" and "deposited" are staff claims. Only a matched, imported bank transaction confirms money is in the bank.
3. **Nothing is silently changed.** Journal lines are immutable, the audit log is append-only, signed originals are write-once; corrections are reversal entries or new versions.
4. **Isolation in the database, not only in code.** Row-level security is forced on every organisation-owned table, so a bug in a query cannot leak another organisation's rows.
5. **No fabrication.** Integrations that are not connected are shown as not connected. AI outputs must cite their data sources (enforced by a check constraint). Synthetic data is flagged and bannered.

## System overview

```
 Browser (EN/LTR, AR/RTL)
   │  HTTPS
   ▼
 Load balancer / TLS  ──►  Next.js app instances (stateless, N ≥ 2)
                              ├─ proxy.ts             auth gate for private routes, public allowlist
                              ├─ Server components    pages (dashboard, portfolio, finance, ops)
                              ├─ Route handlers       /api/* (form posts, CSV export, uploads)
                              └─ lib/*                domain modules (below)
                                   │
                                   ▼
                     PostgreSQL 16 (RLS FORCED)  ◄── PgBouncer (transaction mode) in production
                                   │
                     Object storage (write-once originals)   [local disk in development]

 Planned, not yet built: Redis (rate-limit store, cache), job queue workers (bank feeds,
 alert sweeps, AI extraction), outbound messaging gateway, AI provider adapter.
```

## Modules (`lib/`)

| Module | Responsibility |
|---|---|
| `db.ts` | Connection pool; `withOrg(orgId, fn)` opens a transaction and sets `app.organisation_id` (transaction-local) so RLS applies |
| `auth.ts`, `totp.ts` | scrypt password hashes, opaque session tokens (stored as SHA-256), TOTP (RFC 6238), lockout |
| `rbac.ts`, `context.ts` | Roles → permissions, entity-scoped grants, per-request context loaded in one query |
| `money.ts` | Decimal strings ↔ bigint minor units; formatting (Latin digits in Arabic) |
| `ledger.ts` | Chart of accounts, `postEntry`, `reverseEntry` |
| `leases.ts` | Rent schedule generation (calendar-month periods from the lease start, escalation by lease year), activation postings |
| `collections.ts` | Receipts and allocation, deposits, returned cheques |
| `banking.ts` | Statement parsing and import, matching rules and confidence, confirmation, suspense |
| `reconciliation.ts` | The reconciliation waterfall and saved runs |
| `alerts.ts` | Lease expiry, overdue rent, undeposited cash, unmatched bank credits (auto-resolving) |
| `audit.ts` | Audit records with credential-shaped keys redacted |
| `storage.ts` | Write-once object storage (exclusive create), MIME sniffing |
| `http.ts`, `rate-limit.ts` | Origin (CSRF) checks, trusted client IP, error mapping, throttles |
| `i18n.ts` | English/Arabic dictionaries and labels |

## Request flow (authenticated page)

1. `proxy.ts` rejects requests without a session cookie for private routes.
2. `getAppContext()` (cached per request) resolves the session via a narrow `SECURITY DEFINER` function, then loads grants, organisation and user in **one** query inside an RLS-scoped transaction.
3. The page checks a permission (`requirePage`) and computes the legal-entity scope for its queries.
4. Every data query runs inside `withOrg`, so even an unscoped `select` only sees the caller's organisation.

## Money model

| Stage | Meaning | Ledger effect |
|---|---|---|
| Expected | A rent charge is due | Dr Rent receivable / Cr Rental income (on lease activation) |
| Collected | Staff recorded a receipt | Dr Cash undeposited (cash), Cheques in custody (cheque) or Bank (transfer) / Cr Rent receivable; excess → Suspense |
| Deposited | Staff recorded a deposit slip | Dr Bank / Cr Cash undeposited or Cheques in custody |
| Bank matched | An imported bank transaction is matched and confirmed | No new entry; the receipt is linked to bank evidence |
| Returned | A cheque bounced | Original entry reversed; the charge is open again; alert raised |

Statuses are derived by the views `v_rent_charge_status` and `v_receipt_pipeline`, not stored as free text that can drift:

| Required status | Derived from |
|---|---|
| Expected | charge `expected` (due in the future, nothing paid) |
| Collected | receipt `collected_unreconciled` |
| Cash received but not deposited | receipt `cash_in_hand` |
| Deposited | receipt `deposited_not_matched` |
| Bank matched | receipt `bank_matched` (confirmed bank match ≥ receipt amount) |
| Pending | charge `partially_settled` (part paid, not yet due) |
| Overdue | charge `overdue` / `partially_overdue` |
| Returned cheque | receipt `returned_cheque`; charge `returned_cheque` |
| Disputed | receipt `disputed` |
| Unreconciled | any receipt not yet `bank_matched`; any bank credit without a confirmed match |

## Reconciliation waterfall

For a period and entity scope: `Expected − Bank credits = Σ buckets + Unexplained`.

Expected-side buckets (each is money expected but not yet bank-confirmed in the period): rent not collected, unpaid after a returned cheque, cash received but not deposited, deposited but not confirmed, transfer recorded but not confirmed, disputed, confirmed by the bank outside the period.
Bank-side buckets (negative): credits for other periods or unallocated, credits with a suggested match awaiting confirmation, credits not identified, credits that are not rent.

Each bucket is computed from records with an evidence label (internal record or bank statement). The residual is computed, not forced to zero; if it is non-zero it is displayed as **Unexplained**. A data-quality panel states when bank feeds are not connected or nothing has been matched, so a small gap is never mistaken for a verified one.

## Scaling design

- App instances are stateless (sessions live in PostgreSQL), so they scale horizontally behind a load balancer.
- List pages are paginated server-side (50 rows) with total counts; entry forms with large pick lists live on their own pages with filters.
- Heavy work that does not belong in a request (bank feed polling, alert sweeps, AI extraction) is designed for queue workers; these are not built yet (see ROADMAP).
- Measured capacity and its limits are in [TESTING.md](TESTING.md#load-testing). Sizing guidance is in [DEPLOYMENT.md](DEPLOYMENT.md).
