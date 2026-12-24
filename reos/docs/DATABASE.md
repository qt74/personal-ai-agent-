# Database

PostgreSQL 16, 49 tables in 13 ordered migrations (`db/migrations/`). `npm run migrate` applies pending
files in order, records a SHA-256 of each, and **refuses to run if an applied migration file was edited**:
schema changes are always new migrations.

## Domains

| Migration | Tables |
|---|---|
| 0001 core | `organisation`, `app_user`, `user_session`, `role`, `permission`, `role_permission`, `legal_entity`, `user_role_grant`, `property`, `building`, `unit`, `tenant_party`, `document`, `audit_log` |
| 0002 leasing | `lease`, `rent_charge`, `cheque`, `alert` |
| 0003 finance | `gl_account`, `bank_account`, `journal_entry`, `journal_line`, `payment_receipt`, `payment_allocation`, `cash_deposit`, `bank_import_batch`, `bank_transaction`, `bank_match`, `expense`, `reconciliation_run`; views `v_rent_charge_status`, `v_receipt_pipeline` |
| 0004 operations | `vendor`, `maintenance_request`, `work_order`, `request_attachment` |
| 0005 marketplace | `listing`, `listing_media`, `enquiry`, `viewing`, `tenant_application`, `booking`, `channel_connection` |
| 0006 AI | `ai_agent`, `agent_run`, `approval_request`, `advisory_opinion`, `market_comparable`, `conversation`, `message` |
| 0007 | Reference data: 11 roles, permissions, role→permission map, 10 AI agent definitions |
| 0008, 0011–0013 | Row-level security, scoped bypass functions |
| 0009 | `organisation.is_synthetic` |
| 0010 | Public marketplace functions |

Hierarchy: `organisation → legal_entity → property → building → unit`; `lease` links `unit`, `tenant_party`
and `legal_entity`; every financial row carries `organisation_id` and `legal_entity_id`.

## Invariants enforced by the database

These hold even if application code is wrong:

| Invariant | Mechanism |
|---|---|
| Every journal entry balances (Σ debit = Σ credit, ≥ 2 lines) | Deferred constraint trigger `journal_line_balance_check` |
| Journal lines are never updated or deleted | Trigger `journal_line_no_change`; corrections are reversal entries (`reversal_of_id`) |
| Audit log is append-only | Trigger `audit_log_no_update` |
| A charge cannot be allocated more than its amount; a receipt cannot allocate more than it holds | Trigger `payment_allocation_bounds` |
| One active lease per unit | Unique partial index `lease_active_unit_unique` |
| No overlapping short-stay bookings per unit | Exclusion constraint `booking_no_overlap` (btree_gist) |
| A bank statement row is imported once | `bank_transaction.row_sha256` unique per account |
| Money columns are exact | `numeric(18,2)`; application arithmetic uses bigint minor units |
| Document versions are kept | `document.version` + `supersedes_id`; storage is write-once |
| Advisory opinions cite data | Check constraint: at least one data source |
| Channel credentials are never stored | `channel_connection.credential_ref` (pointer to a secret store) only |

## Row-level security

- Every table with `organisation_id` has RLS **enabled and forced** (owners are not exempt). The policy is `organisation_id = app_current_org()`, where `app_current_org()` reads the transaction-local setting `app.organisation_id`. If it is not set, nothing is visible (fail closed).
- Child tables without the column (`journal_line`, `payment_allocation`, `building`, `listing_media`, `message`, `request_attachment`, `user_role_grant`) are scoped through their parent.
- `organisation` is visible only to itself. Listing or creating organisations requires the transaction-local flag `app.provisioning` (seed and admin scripts only).
- `user_session` is invisible to all organisation-scoped queries; it is reached only through `session_create`, `session_revoke`, `session_mark_mfa` and `auth_lookup_session`.
- Pre-organisation paths (login, public marketplace) use narrow `SECURITY DEFINER` functions that set a transaction-local flag (`app.auth_lookup`, `app.public`), run one fixed query, and clear it. Policies grant only what that query needs, e.g. public listing reads only published listings of vacant or reserved units, with coordinates rounded to about 100 m.
- Tables without RLS are global reference data only: `role`, `permission`, `role_permission`, `ai_agent`, `schema_migration`.
- The application role must not be a superuser or have `BYPASSRLS` (verified for the development role).

The flags protect against accidental cross-organisation access from application bugs. They do not protect
against an attacker who can execute arbitrary SQL as the application role; that is prevented by parameterised
queries throughout and by keeping the role's privileges minimal (see SECURITY.md).

## Indexing and scale

52 indexes cover the hot paths, e.g. `rent_charge(organisation_id, due_date)` (non-void), `rent_charge(lease_id)`,
`payment_receipt(organisation_id, status, received_on)`, `bank_transaction(bank_account_id, value_date)`,
`bank_transaction(organisation_id, match_status, value_date)`, unique session token hash, unique listing slug. The development dataset (43 properties, 361 units, ~300 leases, ~14,000 journal lines) is
small; before production, load a dataset at the target size (thousands of units, several years of history)
and review `EXPLAIN ANALYZE` for the dashboard and reconciliation queries, which aggregate over periods.
Partitioning `journal_line` and `audit_log` by year is the expected next step past tens of millions of rows.

## Backups

Not configured in this repository. See DEPLOYMENT.md for the required setup (PITR, encrypted, restore-tested).
