# System architecture

## 1. Position in the firm's landscape

The firm's existing case management system stays the system of record. Legal Sync AI is an
**independent integration layer** beside it. It reads from the court side, decides what is
safe to propose, and writes only through an approved interface. It replaces nothing.

```
┌──────────────────────┐        ┌──────────────────────────────────────┐      ┌─────────────────┐
│  Court platform      │        │       Legal Sync AI                  │      │  Firm's case    │
│  (external)          │        │       (integration layer)            │      │  management     │
│                      │        │                                      │      │  system         │
│  • cases, documents  │        │  ┌────────────────────────────────┐  │      │  (unchanged)    │
│  • hearings, rulings │───────▶│  │ Connector (one of four)        │  │      │                 │
│  • fees, notices     │  read  │  │ API │ RPA* │ one-click │ import│  │      │  system of      │
└──────────────────────┘  only  │  └───────────────┬────────────────┘  │      │  record         │
                                │                  ▼                   │      │                 │
                                │  ┌────────────────────────────────┐  │      └────────▲────────┘
                                │  │ Immutable original store       │  │               │
                                │  │ (SHA-256 addressed, read-only) │  │               │
                                │  └───────────────┬────────────────┘  │   approved     │
                                │                  ▼                   │   writes only  │
                                │  ┌────────────────────────────────┐  │               │
                                │  │ Agents 01-08 (see §3)          │  │               │
                                │  └───────────────┬────────────────┘  │               │
                                │                  ▼                   │               │
                                │  ┌──────────────┐  ┌──────────────┐  │               │
                                │  │ auto-apply   │  │ review queue │──┼───────────────┘
                                │  │ (routine)    │  │ (human)      │  │
                                │  └──────────────┘  └──────────────┘  │
                                │           audit log (append-only)    │
                                └──────────────────────────────────────┘
   * RPA is inert until written authorisation exists. Phase 1 is one-way: court → firm.
```

## 2. Why this shape

- **One-way.** Nothing is ever written back to the court. Enforced in
  `policy.FORBIDDEN_ACTIONS`, not only in documentation.
- **Original first.** The source document is stored, read-only, before anything parses it.
  Every stored value points back to a page and a character span in that original.
- **Content is data.** Document text is never treated as instructions to the AI. It is
  screened for injection and wrapped inert before it reaches any model.
- **Refuse over guess.** A missing field is reported missing. An unparseable date is
  escalated. An ambiguous case match blocks the whole document.
- **Deterministic where it counts.** Hearing dates, judgments, fees and case identity come
  from rules with provenance, not from a model's free-text output. A language model is an
  optional aid for summaries and unusual layouts, never the authority on a deadline.

## 3. The eight agents

Each agent is a bounded component with one responsibility and an explicit permission. The
Supervisor passes work between them; they never call each other. Any one can be paused
from the dashboard without stopping the rest.

| # | Agent | Permission | Responsibility | Code |
|---|---|---|---|---|
| 01 | Court Monitoring | `read:court` | Find what is new on the authorised source | `agents.CourtMonitorAgent` |
| 02 | Document Intelligence | `read:documents` | Classify, OCR, extract with provenance | `agents.DocumentIntelligenceAgent` |
| 03 | Case Matching | `read:cases` | Attach to the right case — or to nobody | `agents.CaseMatchingAgent` |
| 04 | Data Entry & Sync | `write:allowed_fields` | Apply or stage each field per policy | `agents.DataSyncAgent` |
| 05 | Legal Deadline | `write:hearings` | Hearings; escalate anything needing interpretation | `agents.DeadlineAgent` |
| 06 | Quality Assurance | `read:all` | Completeness, conflicts, confidence | `agents.QualityAssuranceAgent` |
| 07 | Security & Compliance | `halt:sync` | Screen untrusted content, scope checks, halt | `agents.SecurityComplianceAgent` |
| 08 | Supervisor & Operations | `orchestrate` | Workflow, reporting, the stop switch | `agents.SupervisorAgent` |

"Agent" here means a bounded component, not an open-ended autonomous model. That is a
safety property: an agent that cannot do a thing cannot be talked into doing it.

## 4. Synchronisation workflow

```
  ref from connector
         │
         ▼
   fetch original ──▶ SHA-256 ──▶ seen before? ──yes──▶ skip (idempotent, no duplicate)
         │                                   no
         ▼
   preserve original (read-only, hash-addressed)
         │
         ▼
   [07] screen for injected instructions ──found──▶ security event + quarantine
         │                                            (auto-apply disabled for this document)
         ▼
   [02] classify + extract  ──▶ every field: value, page, span, rule, confidence
         │
         ▼
   [03] match case ──unmatched / ambiguous──▶ review queue; no case record touched
         │ matched
         ▼
   [07] is this case in scope? ──no──▶ treated as unmatched
         │ yes
         ▼
   [06] QA: missing fields, conflicts, confidence
         │
         ▼
   [04] per field → policy.decide()
         ├── auto_apply  → new version, status 'applied', audited
         ├── review      → new version, status 'pending' + review item
         └── reject      → unchanged value, skipped
         │
         ▼
   [05] escalate any hearing date that cannot be trusted as-is
         │
         ▼
   notify → audit → sync run summary
```

Human approval closes the loop: approving a `next_hearing_date` is what creates the
calendar entry. Nothing reaches the calendar without a person.

## 5. Field decision rules

```
            ┌─────────────────────────────┐
            │ case match is not 'matched' │──▶ review
            └──────────────┬──────────────┘
                           │ matched
            ┌──────────────▼──────────────┐
            │ value identical to current  │──▶ reject (no-op, no noise)
            └──────────────┬──────────────┘
            ┌──────────────▼──────────────┐
            │ conflicting values found    │──▶ review
            │ or extractor flagged it     │
            └──────────────┬──────────────┘
            ┌──────────────▼──────────────┐
            │ field is CRITICAL           │──▶ review  (hearing date, judgment,
            └──────────────┬──────────────┘             fees, case identity)
            ┌──────────────▼──────────────┐
            │ protected and already set   │──▶ review
            └──────────────┬──────────────┘
            ┌──────────────▼──────────────┐
            │ confidence < threshold      │──▶ review
            └──────────────┬──────────────┘
                           ▼
                      auto-apply
```

The full table is generated from code: [03_DATA_MAPPING.md](03_DATA_MAPPING.md).

## 6. Modules

| Module | Responsibility |
|---|---|
| `textutil.py` | Arabic normalisation, digits, page splitting, span mapping back to the original |
| `extraction.py` | Document classification and the declarative field-rule engine |
| `matching.py` | Case matching and scoring |
| `policy.py` | Field map, sensitivity tiers, decision function, hard boundaries |
| `security.py` | Hashing, injection detection, inert wrapping, redaction |
| `agents.py` | The eight agents |
| `pipeline.py` | The Supervisor workflow, approval, rejection, rollback |
| `connectors.py` | The four integration options |
| `notifications.py` | Per-channel confidentiality policy |
| `store.py` / `schema.sql` | Data access and schema |
| `server.py` | HTTP API, roles, dashboard hosting |
| `evaluate.py` | Measured accuracy against the gold set |
| `gen_docs.py` | Generates the documents that must track the code |

## 7. Technology choices

This build is **Python standard library only** — no dependencies, so it runs and its tests
pass anywhere Python 3.11+ exists. That is a deliberate choice for the proof of concept,
not a production recommendation.

| Concern | This build | Production target | Why the change |
|---|---|---|---|
| Database | SQLite | PostgreSQL | Concurrency, roles, backup tooling |
| Queue | In-process | Redis + worker queue | Retries, scheduling, back-pressure |
| Documents | Text input | PDF/DOCX parsing + Arabic OCR | Real portals serve scans |
| AI | None required | Locally-hosted model for summaries only | Documents must not leave the firm |
| Frontend | Static HTML/CSS/JS | Same, or Next.js if the firm already uses it | Do not add a stack the firm does not run |
| Auth | Bearer tokens | The firm's existing SSO | One identity, one revocation point |
| Deployment | `python3 -m legal_sync.server` | Docker, on-premises or firm-controlled cloud | Data residency |

The guiding rule from the brief holds: do not introduce a technology the firm's existing
infrastructure already covers.
