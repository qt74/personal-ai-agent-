# Implementation roadmap and cost model

## 1. Where the project stands

| Phase | Scope | Status |
|---|---|---|
| 1. Discovery & feasibility | Analysis, options, risks, requirements | ✅ Complete for everything not requiring system access — [01_FEASIBILITY.md](01_FEASIBILITY.md) |
| 2. Proof of concept | Extraction, matching, validation on synthetic documents | ✅ Complete — 94 tests, measured in [09_TEST_REPORT.md](09_TEST_REPORT.md) |
| 3. MVP | Bulk import, matching, human review, dashboard | 🟡 Working end to end on text documents; PDF/DOCX/OCR outstanding |
| 4. System integration | Connect to the firm's case management system | ⛔ Blocked — needs its API or schema |
| 5. Advanced automation | Scheduled sync, notifications, calendar | 🟡 Scheduling and calendar delivery outstanding |
| 6. Security & QA | Security, performance, UAT, recovery testing | 🟡 Functional and security tests exist; pen-test, load and DR testing outstanding |
| 7. Production deployment | Gradual rollout after approval | ⛔ Not started — requires approvals |
| 8. Continuous improvement | Accuracy, cost, issues | ⛔ Not started |

Nothing is reported as integrated. Phase 4 is blocked on information, not effort.

## 2. Remaining work

### Phase 3 completion
1. **Document parsing** — PDF text layer, DOCX, images. *Prerequisite: sample documents.*
2. **Arabic OCR for scans** — select an engine, measure on the firm's worst scans, tune
   confidence penalties against the measurement. *This is the largest technical unknown.*
3. **File upload in the dashboard** — drag-and-drop batch upload (the API route exists).
4. **Held-out evaluation set** — 20–50 real anonymised documents per type with an answer
   key written independently of the rules.

### Phase 4
5. Firm-system connector (read current values, write approved updates, attach documents).
6. Replace placeholder targets in [03_DATA_MAPPING.md](03_DATA_MAPPING.md) with real fields.
7. SSO integration; map firm groups to the four roles.
8. PostgreSQL migration (the SQL is already portable).

### Phase 5
9. Scheduler and job queue with retry and back-off, respecting the source's rate limits.
10. Email and calendar delivery through the firm's own servers.
11. The "Sync with Court" button inside the firm's system (Option C).
12. Official API connector, *if and when* the judicial authority grants access.

### Phase 6
13. Penetration test and dependency review.
14. Load test at the firm's real case volume.
15. Restore-from-backup rehearsal.
16. User acceptance testing with the people who do the work today.
17. Legal and compliance sign-off ([04_SECURITY.md](04_SECURITY.md) §7).

### Phase 7
18. Shadow mode: run alongside manual entry, compare, do not write.
19. Pilot on a limited set of cases with full review of every field.
20. Progressive relaxation of auto-apply thresholds, based on measured accuracy only.

## 3. Sequencing

The ordering is chosen so that value arrives before the blocked work does:

1. **Document parsing + OCR** — makes Option D usable on the firm's real files.
2. **Firm-system connector** — closes the loop and removes the typing entirely.
3. **Scheduling and notifications** — removes the "did anyone check today?" problem.
4. **Official API** — opportunistic; whenever permission arrives.

A realistic calendar cannot be produced until items 4 and 5 of
"What we need from the firm" are answered, because the firm-system connector could be two
days of work against a clean REST API or several weeks against a closed desktop product.
Any schedule quoted before that answer would be invented. What can be said: the work in
Phase 3 is bounded and does not depend on the firm, and shadow mode (item 18) should run
for at least one full hearing cycle before anyone relies on the output.

## 4. Cost model

**Unit prices below are placeholders.** They are structure, not a quotation. Fill them
from the firm's actual contracts and the technical team's real rates, then total.

### One-off
| Item | Driver | Notes |
|---|---|---|
| Document parsing + OCR integration | Engineer-days | Depends on scan quality |
| Firm-system connector | Engineer-days | **Unknown until the system is seen — the dominant uncertainty** |
| SSO integration | Engineer-days | Usually small |
| PostgreSQL migration & deployment | Engineer-days | Schema already portable |
| Held-out evaluation set | Paralegal hours | Anonymisation + answer key |
| Security review / penetration test | Fixed quote | External |
| Legal & compliance review | Fixed quote | External, Qatari practitioner |
| Training and documentation | Days | Manuals already drafted |

### Recurring (monthly)
| Item | Driver | Notes |
|---|---|---|
| Server / container hosting | Instance size | Small: this is not a heavy workload |
| Database + backups | Storage + retention | |
| Object storage for originals | GB stored, grows monotonically | Originals are never deleted |
| OCR | Pages processed | Zero for text PDFs — **process text layers first** |
| Local LLM inference | GPU hours, or none | Zero if summaries are not enabled |
| External AI API | Tokens | **Budget zero.** Not used, and not to be used without authorisation |
| Monitoring and logging | Volume | |
| Maintenance | Engineer-days/month | Higher if Option B (RPA) is ever adopted |

### Cost discipline built into the code
- **Content hashing**: an unchanged document is never reprocessed (verified by test).
- **Rules before models**: the common path costs no inference at all.
- **Incremental sync**: only new documents are fetched.
- **No external AI**: the largest variable cost in comparable systems is absent.

### The return side
Benefit = (baseline minutes per case − automated minutes) × cases per month × loaded hourly
cost, plus the value of errors and missed deadlines avoided. The first term needs the
firm's baseline measurement ([06_KPIS.md](06_KPIS.md) §1). **The second term is usually the
larger one and is the honest reason to do this project**, but it is not quantifiable in
advance and should not be presented as if it were.

No subscription, paid credit or financial commitment has been taken, and none should be
without explicit approval.
