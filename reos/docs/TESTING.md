# Testing report

All results below were produced on a development container on 2026-12-24 against the synthetic dataset
(43 properties, 361 units, ~300 leases, ~14,000 journal lines). Nothing was tested against real bank,
tenant or market data, and no external service was contacted.

## Summary

| Suite | Command | Result |
|---|---|---|
| Type check | `npm run typecheck` | Pass |
| Unit tests (money, lease schedule, bank CSV, TOTP, client IP, pagination) | `npm test` | 17 pass |
| Database integration tests (ledger, RLS, collections, reconciliation, constraints) | `npm test` | 10 pass |
| Ledger and reconciliation invariants on the seeded database | `npm run integrity` | 4 / 4 pass, unexplained difference 0.00 |
| Browser smoke test (13 private routes, details, Arabic RTL, public site, enquiry, role restriction) | `npm run e2e` | Pass, no page errors, no 5xx |
| Production build | `npm run build` | Pass, no warnings |
| Load test | `npm run loadtest` | See below. **500 concurrent active users were not served at acceptable latency on this machine; 1,000 and 3,000 were not achieved** |

## Functional tests

Database tests run inside a transaction that is rolled back, so they never change data.

| Area | What is proven |
|---|---|
| Ledger | An unbalanced entry is rejected by the database; posted lines cannot be edited or deleted; a correction is a reversal; the audit log rejects updates/deletes |
| Isolation | With no organisation set nothing is visible; another organisation sees none of the first one's properties or leases, sees only its own `organisation` row, and no `user_session` rows; public pages can still detect synthetic data |
| Collections | Collected and deposited money is never reported as bank-confirmed without an imported, matched bank transaction |
| Reconciliation | The brief's example — QAR 1,000,000 expected, 950,000 in the bank — is classified completely with 0.00 unexplained; a short deposit appears as a visible gap; a returned cheque re-opens the receivable through a reversal, without editing history |
| Constraints | Over-allocation of a charge is refused; two active leases on one unit are refused; overlapping short-stay bookings are refused |
| Lease schedule | Monthly/quarterly schedules, month-end start dates (31 Jan → 30 Apr → 31 Jul, no drift), escalation applied exactly from lease year 2, payment day, invalid terms refused |
| Money | Exact decimal parsing, no floating-point drift in sums, Arabic formatting with Latin digits |
| Bank CSV | Amount and credit/debit layouts, dd/mm/yyyy dates; unreadable rows reported, not guessed; missing columns refused |
| Security helpers | TOTP matches the RFC 6238 vector, accepts ±1 step only; a forged `X-Forwarded-For` prefix cannot change the client IP |

Two defects were found by these tests during development and fixed: escalation used 365.25-day years
instead of lease years, and month-end start dates drifted (31 Jan → 30 Apr → 30 Jul).

### Manual verification performed

- MFA: a user with MFA enrolled cannot open the dashboard before a valid code; the 5th wrong code revokes the session.
- Login throttle: after 20 failed logins from one IP, further attempts are refused for 15 minutes.
- Startup guard: a production build refuses to start with development secrets.
- Synthetic banner present on internal pages and on public listing index and detail pages in both languages.

## Load testing

### Method

`scripts/loadtest.ts` starts N virtual users. Each logged-in user loops over a weighted mix of real pages —
public listings 25 %, dashboard 15 %, properties 15 %, leases 15 %, collections 10 %, reconciliation 10 %,
maintenance 5 %, health 5 % — with **1–3 s think time** between requests (an active user, about 0.5
requests/s each). Users ramp up over 5 s; each stage runs 60 s; a request counts as an error on HTTP ≥ 400,
on an unexpected redirect for an authenticated page, or after a 30 s timeout. Full per-route results are
in `reports/*.json`.

**Environment and its limits.** One container with 4 vCPU (Intel Xeon 2.3 GHz) and 16 GB RAM ran the app
instance(s), PostgreSQL 16 *and* the load generator at the same time, over loopback. During the
three-instance run the machine's CPU was at about 95 %. These figures therefore describe this machine only;
they are **not** a statement of production capacity.

### Results — one app instance (`reports/loadtest-1-instance.json`)

| Concurrent users | Requests | Throughput | Errors | p50 | p95 | p99 |
|---|---|---|---|---|---|---|
| 500 | 4,946 | 74.8 req/s | 0 % | 4.3 s | 6.2 s | 12.5 s |
| 1,000 | 5,136 | 68.4 req/s | 9.7 % (timeouts) | 6.2 s | 26.7 s | 29.6 s |
| 3,000 | 11,991 | 129.6 req/s* | 57.4 % | 8.0 s | 25.7 s | 28.7 s |

### Results — three app instances, round-robin (`reports/loadtest-3-instances.json`)

| Concurrent users | Requests | Throughput | Errors | p50 | p95 | p99 |
|---|---|---|---|---|---|---|
| 500 | 7,577 | 118.3 req/s | 0.6 % (HTTP 500) | 1.9 s | 4.0 s | 4.4 s |
| 1,000 | 8,356 | 122.9 req/s | 0 % | 5.5 s | 9.4 s | 12.0 s |
| 3,000 | 10,870 | 119.3 req/s | 40.4 % | 10.2 s | 24.9 s | 28.6 s |

\* Throughput at 3,000 users includes requests that failed quickly; successful throughput was lower.

The HTTP 500s were database pool acquisition timeouts and, at peak, PostgreSQL's `max_connections = 100`
being reached (97 connections). The cause was that each server bundle created its own pool in production.
After making the pool a process-wide singleton, the three-instance test was repeated for 500 and 1,000 users
(`reports/loadtest-3-instances-shared-pool.json`):

| Concurrent users | Throughput | Errors | p50 | p95 | p99 | Peak DB connections |
|---|---|---|---|---|---|---|
| 500 | 95.5 req/s | 0 % | 2.7 s | 5.0 s | 5.4 s | 76 (= 3 × 25 + 1) |
| 1,000 | 104.5 req/s | 0 % | 6.8 s | 11.3 s | 18.2 s | 76 |

Errors were eliminated and connections are now bounded exactly by configuration. Throughput is lower than
the earlier run because each instance is now truly limited to 25 connections; the earlier figure was
achieved only by exceeding the configured pool.

### Interpretation

- **Target 500 concurrent active users: not met on this machine.** Throughput was the bottleneck: 500 users at 0.5 req/s need about 250 req/s; one instance delivered about 75 req/s and three instances about 95–120 req/s before the 4 vCPU were exhausted. Requests queued, so p95 latency was 4–6 s instead of a sub-second target.
- **Targets 1,000 and 3,000: not met.** At 3,000 users, 40–57 % of requests failed.
- No deadlocks, no rollbacks, 100 % database cache hit ratio, and no data errors were observed in any run.
- Horizontal scaling works (stateless instances, sessions in the database). The remaining limit in these runs was CPU on a shared 4-vCPU host, not a correctness issue.

### Optimisations made as a result of load testing

| Finding | Change | Effect |
|---|---|---|
| Lease and collections pages sent ~600 KB, rendering up to 500 rows | Server-side pagination (50 rows, total count) on leases, properties, collections and maintenance | Leases 597 → 118 KB, maintenance 238 → 105 KB; single-instance throughput about +60 % (42–45 → 67–74 req/s) |
| Receipt and maintenance forms embedded 360–400-option pick lists on every list view | Moved to `/finance/receipts/new` and `/maintenance/new` with filters | Collections page 586 KB → 96 KB |
| Per-request context used 3 transactions | One query, one transaction | Fewer round trips and fewer connections held per request |
| One pool per server bundle | Process-wide pool | Connection count bounded; HTTP 500s eliminated |

### What must happen before quoting capacity

Repeat `npm run loadtest` from a separate load-generator host against a staging deployment shaped like
DEPLOYMENT.md (dedicated database, several 2-vCPU app instances, PgBouncer), with agreed latency targets
(for example p95 < 1 s for pages and < 300 ms for the health check). Record the results in this file. Until
then, no claim of supporting 500, 1,000 or 3,000 concurrent users should be made.

## How to reproduce

```bash
npm run migrate && SEED_PASSWORD='Synthetic-Dev-2026!' npm run seed
npm run build
ALLOW_INSECURE_LOCAL_PRODUCTION=yes NODE_ENV=production npx next start -p 3000   # local benchmark only
LOAD_PASSWORD='Synthetic-Dev-2026!' LOAD_STAGES=500,1000,3000 LOAD_SECONDS=60 npm run loadtest
# several instances: start more on other ports, then BASE_URLS=http://localhost:3000,http://localhost:3001 …
```
