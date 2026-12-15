# Technical maintenance and operations guide

## 1. Running it

```bash
# development, synthetic data, no dependencies
python3 -m legal_sync.seed legal_sync.db        # synthetic firm cases
python3 -m legal_sync.server                    # http://127.0.0.1:8808

# tests and measurements
python3 -m unittest discover -s legal_sync/tests -t .
python3 -m legal_sync.evaluate
python3 -m legal_sync.gen_docs                  # regenerate generated docs
```

| Variable | Default | Meaning |
|---|---|---|
| `LEGAL_SYNC_DB` | `legal_sync.db` | SQLite path |
| `LEGAL_SYNC_HOST` | `127.0.0.1` | Bind address |
| `LEGAL_SYNC_PORT` | `8808` | Port |
| `LEGAL_SYNC_TOKENS` | *(unset)* | `token:role:name,…` — roles `admin\|lawyer\|clerk\|viewer` |
| `LEGAL_SYNC_STORAGE` | *(unset)* | Directory for preserved originals |

With no tokens the server runs in local dev mode (every request is admin) and **refuses to
bind a non-local address**. Set tokens, or wire SSO, before exposing it anywhere.

## 2. Production deployment

1. PostgreSQL instead of SQLite. `schema.sql` is portable; map `INTEGER PRIMARY KEY
   AUTOINCREMENT` → `BIGSERIAL`, `TEXT` timestamps → `timestamptz`, and convert the two
   audit triggers to `BEFORE UPDATE OR DELETE ... EXECUTE FUNCTION`.
2. Object storage for originals, versioned, with object-lock or equivalent immutability.
3. TLS at the firm's reverse proxy; refuse plain HTTP.
4. The firm's SSO in place of bearer tokens; map groups to the four roles.
5. Run the sync as a scheduled worker, not inside the web process.
6. Encryption at rest on the database volume and the object store.
7. Centralised logs and alerting on: failed runs, security events, review queue age.

## 3. Backup and disaster recovery

| Asset | Protection | Recovery |
|---|---|---|
| Database | Nightly full + continuous WAL archiving | Point-in-time restore |
| Original documents | Versioned, immutable object storage, cross-region copy | Re-fetch by content hash |
| Audit log | Inside the database, append-only; ship to write-once storage | Restored with the database |
| Configuration & policy | In version control | Redeploy |
| Court credentials | Secret store with its own backup | Re-issue if lost |

**Rehearse the restore quarterly.** An untested backup is an assumption.

Recovery targets are for the firm to set; what the design gives you is that the originals
are content-addressed, so a damaged database can be rebuilt by re-ingesting them — the
pipeline is idempotent, so re-running it produces no duplicates.

## 4. Routine maintenance

| Task | Frequency |
|---|---|
| Review open security events | Daily |
| Review the age of the review queue | Daily |
| Check failed sync runs | Daily |
| Re-run `evaluate` after any rule change | Every change |
| Re-run `gen_docs` after any policy change | Every change |
| Review auto-apply thresholds against measured accuracy | Monthly |
| Restore rehearsal | Quarterly |
| Dependency and security review | Quarterly |
| Re-measure accuracy on a fresh held-out sample | Half-yearly |

## 5. Changing extraction rules

Rules live in `extraction.RULES` and are declarative. To add a field:

1. Add `Rule(...)` with a base confidence reflecting how specific the pattern is.
2. Add a `FieldPolicy` in `policy.py` — **a field with no policy is never written**, by design.
3. Add a fixture and an answer-key entry in `fixtures/gold.json`.
4. `python3 -m legal_sync.evaluate` — confirm no regression.
5. `python3 -m legal_sync.gen_docs` — regenerate the mapping and the test report.

Write patterns in natural Arabic orthography; they are normalised at compile time to match
normalised text (alef/yeh/teh-marbuta forms, diacritics, Arabic-Indic digits). Values are
sliced from the **original** text, so what is stored is the court's own wording.

## 6. Operational boundaries

The system refuses, in code, to: file anything with the court, pay anything, delete or
modify an original, edit judgment text, write back to the court platform, touch an
out-of-scope case, bypass authentication, auto-approve a critical field, train on client
data, or send documents to an external AI provider.

Those refusals are in `policy.FORBIDDEN_ACTIONS` and covered by tests. They are not
configuration. Changing one is a code change, a review, and a conversation with the firm's
management — which is the intended level of friction.

## 7. Known limitations

- Text input only; PDF, DOCX and OCR are not implemented in this build.
- Rule-based extraction: a layout unlike the fixtures will under-extract (safely: missing,
  not wrong) until rules are added.
- Hijri dates are never converted — always escalated.
- The synthetic accuracy figure is not a production figure ([06_KPIS.md](06_KPIS.md)).
- No scheduler, no email/push delivery, no calendar integration yet.
- The court connectors are inert by design.
