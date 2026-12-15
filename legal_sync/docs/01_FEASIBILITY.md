# Technical feasibility report — Legal Sync AI

Phase 1 deliverable. Status: **complete for everything that can be determined without
access to the two real systems.** The parts that depend on the court portal and on the
firm's case management system are listed as open questions, not guessed at.

---

## 1. What is being solved

Employees currently re-key information that already exists in digital form. The work is:
open the court portal, look for changes, download documents, read them, type the contents
into the firm's system, attach the file, update hearing dates, judgments, fees and status.

The cost of that loop is not only time. It is:

| Problem | Why it matters |
|---|---|
| Repetition | The same facts are typed twice, once by the court, once by the firm |
| Transcription error | A digit dropped from a case number or an amount |
| Omission | An update nobody opened the portal to see |
| Latency | A judgment published on Sunday entered on Wednesday |
| Missed deadline | The only error on this list that can forfeit a client's rights |
| No coverage guarantee | With hundreds of cases, nobody can say "every case was checked today" |

The last two are the ones that justify the project. Time saved is a bonus; **not missing a
hearing date is the point.**

## 2. Is this technically feasible?

Yes, with one qualification that governs the whole design.

**Feasible and demonstrated in this repository:**

- Classifying Arabic court documents by type.
- Extracting structured fields from them with page-and-span provenance.
- Matching a document to the right case, and refusing to guess when it cannot.
- Deciding per field whether an update may be applied automatically or needs a lawyer.
- Preserving originals, versioning every value, rolling back, and auditing it all.
- Detecting instructions hidden inside documents that try to steer the AI.

All of the above runs today against a synthetic document set, with 94 passing tests and
measured accuracy in [09_TEST_REPORT.md](09_TEST_REPORT.md).

**Not feasible to assert without the firm:**

- *How* the data gets out of the court portal. This is a permissions question, not a
  technical one, and it is answered in §4.
- *Where* it goes in the firm's system. We need that system's API or schema.
- Arabic OCR quality on scanned documents. Until real scans are tested, this is the
  biggest unknown in the project.

## 3. Current state of knowledge about the two systems

This assessment was produced without access to either system. Nothing below is assumed.

| Question | Status |
|---|---|
| Does the court portal publish an official API? | **Unknown — must be confirmed with the judicial authority.** No API has been contacted or assumed. |
| Do the portal's terms of use permit automated access? | **Unknown — must be read and, if needed, permission obtained in writing.** |
| Does the firm's system expose an API? | **Unknown.** The integration layer is written so that only one module changes once it does. |
| What are the firm's real field names? | **Unknown.** `docs/03_DATA_MAPPING.md` uses placeholders, clearly marked. |
| What document formats does the portal serve? | **Unknown.** This build processes text; PDF/DOCX/OCR is a named, costed work item. |

The system contains an `OfficialApiConnector` and an `AuthorisedRpaConnector`. Both are
**inert**: they raise a clear error rather than pretend an integration exists. That is
deliberate — a connector that silently returns nothing is worse than one that refuses.

## 4. Comparison of integration options

| | A. Official API | B. Authorised RPA | C. One-click sync | D. Document import |
|---|---|---|---|---|
| **How** | Court-provided endpoints/webhooks | Browser automation with written permission | A button in the firm's system that runs A, B or D | Employee uploads what they already downloaded |
| **Available today?** | Unknown | Only with written authorisation | Depends on A/B/D | **Yes, immediately** |
| **Legal risk** | Lowest | Highest — terms of use, possible breach | Inherits | Lowest — no court access at all |
| **Fragility** | Low — versioned contract | High — breaks on any layout change | Inherits | Low |
| **Coverage** | Complete, including push updates | Whatever the portal shows | On demand only | Only what a human downloads |
| **Removes the portal visit?** | Yes | Yes | Yes | No — but removes all the typing |
| **Effort** | Low once granted | High to build, higher to maintain | Low | Low — **built in this repository** |
| **Status here** | Typed skeleton, inert | Contract only, refuses to run | API route exists (`POST /api/sync`) | **Working** (`POST /api/import`) |

### Recommendation

**Pursue A. Ship D now. Treat B as a last resort that needs written permission first.**

Reasoning:

1. **Option D gives most of the benefit with none of the legal exposure.** The employee
   still visits the portal and downloads, but the reading, extracting, matching, typing,
   attaching and deadline-tracking — the great majority of the labour and all of the
   transcription risk — disappear. It needs no permission from anyone. It works today.
2. **Option A is the only sustainable end state.** Ask the judicial authority formally.
   The architecture is already API-shaped, so adopting it is a connector swap.
3. **Option B should not be built on an assumption.** Automating a judicial portal may
   breach its terms, and the system must never defeat CAPTCHA or MFA — that boundary is
   enforced in code (`policy.FORBIDDEN_ACTIONS`), not just stated in a document. If the
   authority permits it in writing, the authorisation reference is recorded in the
   connector and in the audit log before anything runs.
4. **Option C is a user-interface over whichever of A/B/D is live**, not an integration
   method in its own right.

## 5. Principal risks

| Risk | Severity | Mitigation in the design |
|---|---|---|
| Wrong document attached to a case | **Critical** | Matching needs the court's own case key; ambiguity routes to a human; parties are cross-checked; `test_matching_policy` covers each path |
| Hearing date wrong or missed | **Critical** | Hearing dates are a `critical` field: never auto-applied. Hijri and ambiguous dates are escalated, never converted |
| A judgment silently altered | **Critical** | Operative text is stored verbatim, never summarised in place; AI summaries are labelled separately; originals are immutable |
| Document contains AI-directed instructions | **High** | Content is treated as untrusted data; injection patterns are detected, the document is quarantined, and auto-apply is disabled for it |
| Unauthorised case accessed | **High** | `sync_enabled` scoping; out-of-scope cases are provably untouched (`test_out_of_scope_case_is_never_written_to`) |
| Court portal access withdrawn | High | Option D keeps working with no portal access at all |
| Arabic OCR mis-reads a scanned judgment | **High, unmeasured** | Confidence is reduced for OCR text; low confidence routes to review. **The real mitigation is measurement on real scans, which has not happened yet** |
| Portal layout changes (if B is ever used) | Medium | Rules are declarative and versioned; the evaluation harness detects regressions |
| Duplicate records from repeated syncs | Medium | Content-hash idempotency, verified by test |
| Confidential data leaving the firm | **Critical** | No external AI call in this build; per-channel notification redaction; local-model option in [04_SECURITY.md](04_SECURITY.md) |

## 6. What we need from the firm

Development can continue on synthetic data without any of this. None of it should be sent
over chat or email; all of it is collected directly by the technical team.

**To decide the integration method**

1. Written confirmation of whether the court portal offers an official API or data service.
2. A copy of the portal's terms of use.
3. Whether the firm already holds, or can obtain, written authorisation for automated access.

**To connect to the firm's system**

4. API documentation, or the database schema, of the existing case management system.
5. The real field names behind each row in [03_DATA_MAPPING.md](03_DATA_MAPPING.md).
6. How the firm authenticates users (SSO provider, roles, who may approve what).

**To make the system accurate**

7. **20–50 real documents of each type, anonymised**, as a held-out evaluation set. This is
   the single most valuable thing the firm can provide: without it, no honest production
   accuracy figure exists.
8. Whether documents arrive as text PDFs, scans, or both — and a sample of the worst scans.

**To make the figures real**

9. Stopwatch timings of the current manual process for 10–20 cases (`POST /api/measure`).
   Until these exist the dashboard shows "not measured", by design.

**To decide policy**

10. Which cases are in scope for synchronisation.
11. Which fields the firm is comfortable having updated automatically — the defaults in
    this build are deliberately conservative.
12. Confirmation from a qualified Qatari practitioner on data protection, professional
    confidentiality and judicial-platform rules (see [04_SECURITY.md](04_SECURITY.md) §7).

## 7. Conclusion

The hard part of this project is not the automation. It is making automation that a lawyer
can trust with a deadline. That is why the system is built to show its work — every value
points back to a page and a span in an unaltered original — and to refuse rather than
guess. Option D can be in use as soon as the firm's system is connected; Option A follows
if and when the judicial authority grants it.
