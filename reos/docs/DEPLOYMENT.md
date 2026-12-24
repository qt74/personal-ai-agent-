# Deployment

This repository has been run only on a single development machine. No production environment exists yet.
This document is the required target setup; items marked **required** must be in place before real data
is loaded.

## Topology

```
Internet ─► CDN / WAF ─► Load balancer (TLS 1.2+, HSTS) ─► App instances (Next.js, N ≥ 2, stateless)
                                                              │
                                   PgBouncer (transaction mode) ─► PostgreSQL 16 primary ─► standby (sync/async)
                                                              │
                                   Object storage (versioned, write-once/object lock) for documents
                                   Redis (rate limits, cache)              [planned]
                                   Worker instances (queue: bank feeds, alerts, AI)   [planned]
                                   Secret manager / KMS (session secret, DB credentials, integration keys)
```

Hosting in Qatar or in a region acceptable under Qatar's personal data protection law (Law No. 13 of 2016)
should be confirmed with the owner's legal adviser before go-live.

## Configuration

All configuration is via environment variables; see `.env.example`. Secrets come from the secret manager,
never from files in the image. The server **refuses to start** in production if `SESSION_SECRET` is the
development default, `DATABASE_URL` contains the development password, or `PUBLIC_BASE_URL` is not HTTPS.
`ALLOW_INSECURE_LOCAL_PRODUCTION` must never be set outside a developer machine.

## Database (required)

1. PostgreSQL 16+, extensions `pgcrypto`, `btree_gist`.
2. Two roles: a **migration owner** (owns the schema, used only by `npm run migrate` in the release pipeline) and an **application role** that is not a superuser, has no `BYPASSRLS`, and holds only `SELECT/INSERT/UPDATE` on application tables plus `EXECUTE` on the definer functions. Note that RLS is forced, so even the owner role is filtered, but superusers are not.
3. Run migrations as a release step before new app instances start; never at app startup.
4. Point-in-time recovery: continuous WAL archiving + daily base backups, encrypted, retained ≥ 35 days, copied to a second region/account. **Restore must be rehearsed** and timed before go-live, then quarterly.
5. Encryption at rest (provider-managed or KMS) and TLS between app and database.

### Connection sizing

`withOrg` uses transaction-local settings (`set_config(..., true)`), so it is compatible with PgBouncer in
transaction mode. Without PgBouncer, keep `instances × PG_POOL_MAX + admin headroom < max_connections`.
The load test showed pool-acquisition timeouts and "remaining connection slots" errors once the machine
was saturated and 3 × 25 connections approached the default `max_connections = 100`; size this explicitly.

## Application instances

- Build once (`npm ci && npm run build`), run `npm start` (or `next start -p $PORT`) behind the load balancer, at least two instances across zones.
- Health check: `GET /api/health` (returns 503 when the database is unreachable).
- `TRUSTED_PROXY_HOPS` must equal the number of proxies that append `X-Forwarded-For`.
- Rate limits are per instance until Redis is added (see SECURITY.md); configure equivalent limits on the WAF for `/api/auth/*` and `/api/public/*` in the meantime.

### Capacity planning

Measured on one 4-vCPU machine shared by the app, PostgreSQL and the load generator (see TESTING.md): about
75 requests/s for one app instance and about 120 requests/s for three instances, after which the machine's
CPU was the limit. A user actively clicking every 1–3 s generates about 0.5 requests/s, so 500 such users
need roughly 250 requests/s.

**Estimate, to be verified by re-running the load test on the target infrastructure:** 500 concurrently
active users need on the order of 4–6 app instances with 2 vCPU each, plus a dedicated database with 4+ vCPU,
with p95 page latency targets set before the test. 1,000 and 3,000 active users scale the app tier roughly
linearly; the database tier must then be measured, and read replicas or caching of dashboard aggregates are
the expected next steps. No capacity figure should be quoted to users until that test is run.

## Documents

`lib/storage.ts` writes to local disk with exclusive create. For more than one instance, replace it with an
object-storage driver (S3-compatible) with versioning and object lock (compliance mode) on the bucket, and
server-side encryption. Storage keys are already partitioned per organisation and month and include the file hash and a random UUID, and the SHA-256 of every file is stored in `document.sha256` for integrity checks.

## Observability (required)

- Structured logs to a central store; never log request bodies on `/api/auth/*`, `/api/receipts`, `/api/bank/*`.
- Metrics: request rate, p95 latency, error rate, DB pool waiting count, DB connections, replication lag.
- Alerts: health check failures, error rate, unbalanced-ledger check (`npm run integrity` nightly, alert on non-zero exit), backup failures.

## Release checklist

1. `npm run typecheck && npm test` green; migrations reviewed.
2. Backup taken and verified; run `npm run migrate` with the migration role.
3. Deploy new instances; health checks pass; smoke test (`BASE_URL=https://staging… npm run e2e` against staging with synthetic data).
4. Run `npm run integrity`; it must pass.
5. Keep the previous image for rollback. Migrations are forward-only; a failed release is fixed by a new migration, not by editing an applied one.
