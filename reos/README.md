# REIOS — Real Estate Intelligence OS

A multi-entity property, leasing and financial-control platform for a private portfolio owner in Qatar
(200–500 properties today, designed to grow to thousands). Next.js 16 + TypeScript + PostgreSQL 16 with
row-level security. English (LTR) and Arabic (RTL). Currency QAR, time zone Asia/Qatar.

> **Status: Phase 1 + Phase 2 core (foundation, property and lease management, collections, bank
> reconciliation) are built and tested.** Later phases (AI advisor and agents, tenant portal, channel
> integrations) have their database schema in place but no runtime yet. See [docs/ROADMAP.md](docs/ROADMAP.md)
> for an exact list of what is built and what is not.

> **All data in a fresh install is synthetic.** The seed script generates a fictional portfolio and the
> UI shows a permanent "SYNTHETIC DATA" banner for any organisation flagged `is_synthetic`. No real bank,
> tenant, listing or market data is included, and no external service is contacted.

## What works today

| Area | Built |
|---|---|
| Portfolio | Owner → legal entity → property → building → unit; tenants; lease register with filters and pagination |
| Leases | Create lease, rent schedule generation (monthly/quarterly/semi-annual/annual, escalation in basis points), activation posts ledger entries, document upload with version history (originals never overwritten) |
| Ledger | Double-entry journal, balanced-entry enforcement in the database, immutable lines, corrections only by reversal, per-entity chart of accounts |
| Collections | Receipt recording (cash, cheque, transfer, card, online) with allocation to charges; cash custody; deposits; returned cheques with automatic reversal and alert |
| Banking | CSV statement import with de-duplication, rule-based matching with confidence scores, human confirmation below 0.95, suspense posting for unidentified credits |
| Reconciliation | Expected → collected → deposited → bank waterfall where every riyal of difference is assigned to one evidence-backed bucket; an unexplained residual is shown, never hidden; CSV export; signed-off runs |
| Command center | KPIs, gap analysis, per-entity view, occupancy by category, alerts |
| Marketplace | Public listing pages in English and Arabic, JSON-LD, canonical/hreflang, sitemap, robots, enquiry form with rate limiting |
| Operations | Maintenance requests with SLA, work orders, recurring-problem detection |
| Security | RBAC with 11 roles and entity-scoped grants, FORCE RLS on every tenant table, TOTP MFA verification, lockout, CSRF origin checks, CSP, append-only audit log |

## Quick start (development)

Requirements: Node.js 22+, PostgreSQL 16+ (extensions `pgcrypto`, `btree_gist`).

```bash
cp .env.example .env            # then edit DATABASE_URL etc.
npm install
npm run migrate                 # applies db/migrations in order, refuses edited migrations
SEED_PASSWORD='choose-a-dev-password' npm run seed   # synthetic portfolio, clearly flagged
npm run dev                     # http://localhost:3000
```

Synthetic users (all with `SEED_PASSWORD`): `owner@`, `controller@`, `accountant1@`, `accountant2@`, `pm@`,
`leasing@`, `maintenance@`, `technician@`, `support@`, `auditor@example.test`.

## Checks

```bash
npm run typecheck     # TypeScript
npm test              # unit + database integration tests (rolled back, needs DATABASE_URL)
npm run integrity     # read-only ledger and reconciliation invariants on the current database
npm run e2e           # browser smoke test against a running server (needs Playwright)
npm run loadtest      # concurrent-user load test; see docs/TESTING.md before quoting numbers
```

## Documentation

| Document | Contents |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | System design, module boundaries, request flow, money model |
| [DATABASE](docs/DATABASE.md) | Schema, invariants enforced in SQL, RLS model, migrations |
| [API](docs/API.md) | HTTP endpoints, permissions, inputs and responses |
| [SECURITY](docs/SECURITY.md) | Threat model, controls, known gaps |
| [DEPLOYMENT](docs/DEPLOYMENT.md) | Production topology, configuration, sizing, backups |
| [TESTING](docs/TESTING.md) | Test inventory, results, load-test report and its limits |
| [INTEGRATIONS](docs/INTEGRATIONS.md) | Banks, channels, messaging, AI: what each needs before it can be connected |
| [ROADMAP](docs/ROADMAP.md) | Phases 1–6, built vs not built |
