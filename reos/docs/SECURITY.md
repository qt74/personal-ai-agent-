# Security

## Threat model (summary)

| Asset | Main threats | Primary controls |
|---|---|---|
| Financial records | Silent edits, deletion, fabricated "bank confirmed" status | Immutable journal lines, reversal-only corrections, append-only audit, bank-match evidence required for `bank_matched` |
| Cross-organisation data | Query bug or missing filter leaks another owner's data | Forced RLS on every organisation table, fail-closed setting, narrow definer functions for pre-auth paths |
| Accounts | Credential stuffing, password spraying, MFA guessing, session theft | scrypt, lockout, per-IP throttle, MFA attempt limits, opaque hashed session tokens, HttpOnly/Secure cookies, server-side revocation |
| Documents | Overwriting signed originals, malicious uploads | Write-once storage (exclusive create), content sniffing, size limits, versioning |
| Public site | Spam, scraping of private data | Rate-limited enquiries with honeypot, public functions expose only published listing fields with coarse coordinates |
| Integrations (future) | Credential leakage, unauthorised money movement | Credentials only as references to a secret store; no endpoint can move money; AI agents restricted to read and draft permissions with approval gates |

## Controls in place

**Authentication.** Passwords (minimum 12 characters) hashed with scrypt (N=2^14, r=8, p=1, 16-byte salt, 64-byte key, parameters stored with the hash, constant-time comparison). A login failure returns the same message for an unknown account and a wrong password. 5 failures lock the account for 15 minutes (stored in the database, so it holds across instances). Failed logins are also limited to 20 per client IP per 15 minutes. Sessions are 256-bit random tokens; only a keyed SHA-256 of each (with `SESSION_SECRET`) is stored; lifetime is `SESSION_TTL_HOURS` (default 12); logout revokes server-side.

**MFA.** TOTP per RFC 6238 (verified against the RFC test vectors). Users with MFA enrolled get a session that cannot reach any private page until a code is verified. 5 wrong codes revoke the session; 15 per user per hour block further attempts. *Enrolment UI is not built yet* (see Gaps).

**Authorisation.** 11 roles mapped to permissions; grants are organisation-wide or scoped to one legal entity. Handlers check permission against the legal entity of the record being changed. Sensitive permissions (e.g. reconciliation sign-off, bank matching) are separate from recording permissions, so an accountant can record but not confirm their own collections against the bank.

**Data isolation.** See DATABASE.md, "Row-level security". Verified by an integration test that switches organisations inside one transaction and asserts zero visibility, including `organisation` and `user_session`.

**Web.** `Origin` checked on every POST (CSRF). CSP `default-src 'self'`, `frame-ancestors 'none'`, `form-action 'self'`; HSTS (2 years, preload); `X-Content-Type-Options: nosniff`; `Referrer-Policy: strict-origin-when-cross-origin`; no `X-Powered-By`. CSV exports neutralise formula injection. All SQL is parameterised.

**Client IP.** Taken from `X-Forwarded-For` counting `TRUSTED_PROXY_HOPS` from the right, so a client cannot spoof its address by sending its own header.

**Audit.** Every mutation and every login/MFA event is written to `audit_log` (actor, action, subject, before/after, IP). The table rejects updates and deletes. Keys that look like credentials (`password`, `secret`, `token`, `otp`, `iban`, …) are redacted before writing.

**Configuration safety.** In production the server refuses to start with the development session secret, the development database password or a non-HTTPS public URL.

**AI and automation boundaries (enforced in schema).** Agents have explicit allowed permissions that exclude any money movement; actions listed in `requires_approval_for` must go through `approval_request`. Messages record `sender_kind` so AI-written messages are never presented as written by an employee. Advisory opinions must cite at least one data source.

## Known gaps (must be closed before production use with real data)

| Gap | Risk | Planned fix |
|---|---|---|
| MFA enrolment UI and enforcement for privileged roles | Owners/controllers can currently use password-only accounts | Enrolment page (QR + recovery codes); require MFA for owner, controller, accountant, admin |
| `mfa_secret` stored unencrypted | DB dump exposes second factor | Envelope encryption with a KMS key |
| TOTP code replay within its 90 s window | A shoulder-surfed code can be reused once | Store last accepted time step per user |
| Rate-limit counters are in-process | Limits multiply by the number of app instances | Move counters to Redis (interface already isolated in `lib/rate-limit.ts`) |
| No malware scanning of uploads | Malicious PDF stored and later downloaded | Scan on upload (e.g. ClamAV or the storage provider's scanner) before marking available |
| Session idle timeout and device list | Long-lived sessions on shared devices | Idle timeout, "sign out everywhere", session list |
| Password policy | Weak passwords possible for new users | Minimum length + breached-password check at user creation (user management UI not built) |
| No external penetration test | Unknown unknowns | Independent test before go-live |
| Backups, encryption at rest, key management | Data loss, exposure | Provided by deployment (see DEPLOYMENT.md); not part of this repository |

## Reporting

Security issues should be reported privately to the owner's designated contact, not in public issue trackers.
