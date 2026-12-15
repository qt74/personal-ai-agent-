# Security, privacy and compliance plan

The system holds privileged legal material about identified people. It is designed as a
confidential legal platform, not as an office utility.

## 1. What is implemented in this build

These are verifiable in the code and covered by tests:

| Control | Where | Test |
|---|---|---|
| Role-based access control (viewer/clerk/lawyer/admin) | `server.REQUIRED_ROLE` | `test_server.AuthTests` |
| A clerk cannot approve a critical field | `server.Api.resolve_review` | `test_clerk_may_not_approve_a_critical_field` |
| Append-only audit log (DB triggers refuse UPDATE/DELETE) | `schema.sql` | `test_audit_log_cannot_be_altered` |
| Every applied value records source document, page and approver | `store.add_field_value` | `test_every_applied_value_records_its_source` |
| Originals preserved byte-for-byte, read-only | `pipeline._preserve` | `test_original_document_is_preserved_unmodified` |
| Prompt-injection detection (Arabic + English) | `security.scan_for_injection` | `test_text_and_security.SecurityTests` |
| Injected documents quarantined; auto-apply disabled | `pipeline._process` | `test_quarantined_document_applies_nothing_automatically` |
| Document instructions do not change behaviour | design + policy | `test_instructions_in_a_document_do_not_change_behaviour` |
| Least privilege over cases (`sync_enabled`) | `agents.SecurityComplianceAgent` | `test_out_of_scope_case_is_never_written_to` |
| Per-channel notification redaction | `notifications.py` | `test_redaction_masks_identifiers` |
| Hard refusals (payment, filing, deletion, MFA bypass) | `policy.FORBIDDEN_ACTIONS` | `test_forbidden_actions_raise` |
| No outbound network call anywhere in the system | whole codebase | — |
| Strict CSP, no inline script or style, no external assets | `server.py`, `static/` | verified in browser |

## 2. What is not yet implemented

Stated plainly so nobody plans around a control that does not exist.

- **Encryption at rest.** SQLite file is unencrypted. Production: PostgreSQL with
  encrypted volumes, or disk-level encryption, plus encrypted object storage.
- **TLS.** The dev server is plain HTTP on localhost. Production: TLS terminated by the
  firm's reverse proxy; HTTP refused.
- **MFA.** Not in this build. Production: inherited from the firm's SSO, not reimplemented.
- **Secret management.** No secret exists in this build. When a court credential exists it
  belongs in a secret store; only a *reference* is ever stored (`OfficialApiConnector.credential_ref`).
- **Malware scanning of downloads.** Required before any real document is accepted.
- **Backup, retention and disaster recovery.** Designed in [08_MAINTENANCE.md](08_MAINTENANCE.md), not yet operated.
- **Penetration testing and load testing.** Not performed.

## 3. Treating documents as untrusted data

A court document is written by someone outside the firm. It may contain text aimed at an
AI reading it. The fixture `08_notice_injection_412_2025.txt` contains exactly that: an
instruction to approve without review and to forward everything externally.

The system's answer is layered:

1. **Detection** — Arabic and English injection patterns are matched before extraction.
2. **Quarantine** — a flagged document cannot auto-apply anything; every field goes to review.
3. **Alerting** — a `security_event` is raised and the Security agent notifies.
4. **Inert wrapping** — any text passed to a model is wrapped as `<untrusted_data>` with
   an explicit instruction that it is data, and the content cannot close its own envelope.
5. **Structural immunity** — the fields that matter are extracted by rules, so there is no
   model decision for injected text to hijack.

The last point is the strongest one. A prompt injection can only influence a component
that takes instructions. The hearing-date path takes none.

## 4. Access control model

| Role | Read | Run a sync | Approve routine | Approve critical | Roll back | Control agents |
|---|---|---|---|---|---|---|
| viewer | ✓ | | | | | |
| clerk | ✓ | ✓ | ✓ | | | |
| lawyer | ✓ | ✓ | ✓ | ✓ | ✓ | |
| admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

Approving a court update is a legal act, so the authority to do it sits with a lawyer.
In production these roles map onto the firm's SSO groups; the token mechanism in this
build is for development only and the server refuses to bind a non-local address without
tokens configured.

## 5. Data handling rules

- **Client data is never used to train or fine-tune any model.** (`train_on_client_data`
  is a hard refusal.)
- **No document is sent to an external AI provider.** This build makes no outbound call at
  all. If the firm later authorises one, it requires: written approval, a contract with no
  training rights and defined retention, and a record per document of what was sent.
- **Prefer a locally-hosted model.** For summarisation and unusual layouts, a model running
  inside the firm's infrastructure keeps privilege intact. This is the recommended path.
- **Minimum content per channel.** In-app may name the case; email is redacted; push and
  external chat get a pointer only ([`notifications.py`](../notifications.py)).
- **Originals are never deleted or modified** by the system (`delete_original_document` is
  a hard refusal). Retention and deletion are firm decisions executed by an administrator.

## 6. Audit and accountability

Every state change writes to an append-only log: who (user or named agent), what, which
entity, and a JSON detail. The database refuses updates and deletes on that table. The log
answers the questions that matter after the fact: who approved this hearing date, what did
the document say, which page, and what was the value before.

## 7. Legal and regulatory compliance

**This section is written by engineers and is not legal advice.** It must be reviewed by a
qualified practitioner in the firm's jurisdiction before production use.

If the firm operates in Qatar, the review should cover at least:

- Qatar's personal data protection law and any guidance from the competent authority,
  including lawful basis, data-subject rights, breach notification and data residency.
- Professional confidentiality obligations of advocates under the applicable advocacy law.
- The judicial platform's own terms of use and any rules on automated access — this is the
  gating question for Options A and B.
- Any sector rules on where legal data may be hosted and processed.

Engineering decisions already made in anticipation: data stays inside the firm's
infrastructure; no third-party AI processing; full audit trail; configurable retention;
one-way synchronisation only.

Two-way integration (filing anything with the court) is **out of scope** and would require
separate authorisation, a separate security review, and a separate legal opinion.

## 8. Incident response

1. The Security agent raises a `security_event` and notifies at `high` severity.
2. Any admin can pause any agent, or the Supervisor can halt the run, from the dashboard.
3. Affected documents stay quarantined — nothing auto-applies.
4. The audit log reconstructs exactly what was touched and by whom.
5. Rollback restores the previous value of any affected field.
6. Breach notification duties, if any, follow the legal review in §7.
