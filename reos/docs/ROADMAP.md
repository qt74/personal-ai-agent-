# Roadmap

Status as of this commit. "Built" means implemented, exercised by tests or the browser smoke test, and
working on the synthetic dataset. "Schema only" means tables and constraints exist but no application code
uses them yet.

## Phase 1 — Foundation  ✅ built

- Next.js + TypeScript app, PostgreSQL schema (13 migrations), migration runner with tamper check
- Multi-organisation isolation with forced RLS; multi-entity model with consolidated and per-entity views
- Authentication (scrypt, sessions, lockout, IP throttle), TOTP MFA verification, RBAC with 11 roles and entity-scoped grants
- Append-only audit log; synthetic-data flag and banner; English/Arabic UI with RTL
- Deterministic synthetic seed; integrity checker

## Phase 2 — Property, leasing and financial control  ✅ core built

Built:
- Property hierarchy, unit status, tenants, lease register and detail, lease creation with schedule and escalation
- Document upload with versioning (originals never overwritten)
- Double-entry ledger with chart of accounts per entity, reversal-only corrections
- Receipts (all methods), allocation, suspense, cash custody, deposits, returned cheques
- Bank CSV import, matching rules with confidence, human confirmation, suspense posting
- Reconciliation waterfall with evidence, CSV export, saved runs; alerts; owner command center

Not built yet:
- AI contract extraction (documents are stored with `extraction_status = pending`; terms are entered manually)
- Expense entry UI (table and ledger posting exist), vendor payments, owner distributions
- Lease amendment, renewal and termination workflows; deposit refund
- Financial statements (P&L, balance sheet per entity), period close and lock
- MFA enrolment UI; user and employee management UI

## Phase 3 — Marketplace and tenant acquisition  ◐ partly built

Built: public listing pages EN/AR, structured data, sitemap, robots, enquiry capture.
Not built: listing editor and media upload, viewing scheduling UI, application screening, portal feeds,
short-stay channel sync (see INTEGRATIONS.md).

## Phase 4 — AI customer service and operations  ◐ partly built

Built: maintenance requests, work orders, SLA tracking, recurring-problem detection.
Schema only: conversations and messages with AI/human disclosure, escalation fields.
Not built: tenant portal, messaging channels, AI responder, employee task routing UI.

## Phase 5 — AI advisor and agents  ○ schema only

Schema: 10 agent definitions with permission limits, agent runs, approval requests, advisory opinions with
mandatory sources, market comparables.
Not built: agent runtime, advisor UI, personal assistant, market data source.

## Phase 6 — Scale, hardening and go-live  ◐ partly done

Done: pagination, single-query request context, load-test harness and measured results (see TESTING.md),
startup configuration guard, security review fixes listed in SECURITY.md.
Not done: Redis (shared rate limits, caching), job queue and workers, object storage driver, PgBouncer,
production deployment, backups and restore drill, external penetration test, load test on production-sized
infrastructure, closing the gaps in SECURITY.md.

## Recommended next steps, in order

1. Close the SECURITY.md gaps that block real data (MFA enrolment and enforcement, secret encryption, shared rate limits).
2. Deploy a staging environment as in DEPLOYMENT.md and repeat the load test there.
3. Expense entry, financial statements per entity and period close, which complete financial control.
4. Start bank feed onboarding with the owner's banks (lead time is commercial, not technical).
5. AI contract extraction with human confirmation, then the advisor with a licensed market data source.
