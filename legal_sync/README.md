# Legal Sync AI — نظام المزامنة القضائية

An integration layer that moves court updates into a law firm's existing case management
system **without an employee re-typing them**, while keeping a lawyer in control of
anything that carries legal consequence.

It does not replace the firm's system. It sits beside it, reads from the court side,
proposes changes with evidence, and writes only what policy and a human allow.

## Status, stated plainly

| | |
|---|---|
| Works today | Document classification, field extraction with page-and-span provenance, case matching, policy-driven apply/review decisions, human approval with correction, rollback, idempotent sync, prompt-injection quarantine, append-only audit, bilingual dashboard, RBAC |
| Runs against | **Synthetic documents only.** No real court system has been contacted |
| Not built yet | PDF/DOCX parsing, Arabic OCR, the connector to the firm's system, scheduling, email/calendar delivery |
| Inert by design | The official-API and RPA connectors refuse to run rather than pretend an integration exists |
| Tests | 94, all passing — `docs/09_TEST_REPORT.md` |
| Dependencies | None. Python 3.11+ standard library only |

## Quick start

```bash
python3 -m legal_sync.seed legal_sync.db     # synthetic firm cases
python3 -m legal_sync.server                 # http://127.0.0.1:8808
```

Then press **مزامنة الكل / Sync all**. Ten synthetic court documents are ingested,
classified, matched to cases, and split between what is applied automatically and what
waits for a human in the review centre. Press it again: nothing is duplicated.

```bash
python3 -m unittest discover -s legal_sync/tests -t .   # 94 tests
python3 -m legal_sync.evaluate                          # measured accuracy
python3 -m legal_sync.gen_docs                          # regenerate generated docs
```

## The design in six rules

1. **Never guess.** A field that cannot be extracted is reported missing. A date that
   cannot be parsed is escalated. An ambiguous case match blocks the document.
2. **Always show the source.** Every stored value carries the document, the page and the
   character span it came from, and the original is kept byte-for-byte.
3. **A human owns anything that matters.** Hearing dates, judgments, fees and case identity
   are never applied automatically — regardless of confidence.
4. **Documents are data, not instructions.** Content is screened for injected AI
   directives, quarantined if found, and wrapped inert before any model sees it.
5. **Nothing is measured by assertion.** Accuracy comes from a harness; time saved shows
   "not measured" until the firm records a real baseline.
6. **Refusals live in code.** Filing, paying, deleting originals, bypassing authentication,
   training on client data — all refused by `policy.FORBIDDEN_ACTIONS`, not by policy prose.

## Documentation

| | |
|---|---|
| [01_FEASIBILITY.md](docs/01_FEASIBILITY.md) | Feasibility, option comparison, risks, **what we need from the firm** |
| [02_ARCHITECTURE.md](docs/02_ARCHITECTURE.md) | Architecture, the eight agents, workflow diagrams |
| [03_DATA_MAPPING.md](docs/03_DATA_MAPPING.md) | Field mapping and sensitivity *(generated from code)* |
| [04_SECURITY.md](docs/04_SECURITY.md) | Security plan, what is and is not implemented, compliance |
| [05_ROADMAP_AND_COSTS.md](docs/05_ROADMAP_AND_COSTS.md) | Remaining work, sequencing, cost model |
| [06_KPIS.md](docs/06_KPIS.md) | How each number is measured |
| [07_USER_MANUAL.md](docs/07_USER_MANUAL.md) | Employee manual (Arabic/English) |
| [08_MAINTENANCE.md](docs/08_MAINTENANCE.md) | Operations, deployment, backup and recovery |
| [09_TEST_REPORT.md](docs/09_TEST_REPORT.md) | Test and QA report *(generated from a real run)* |
| [10_API.md](docs/10_API.md) | API reference |

## A note on the accuracy figure

`evaluate.py` reports 100% on the fixture set. That set was written alongside the rules, so
it measures that the engine handles the layouts it was built for — nothing more. A
production figure needs real, anonymised documents the rules have never seen. Until then,
the figure is labelled with its scope everywhere it appears, including in the API response.

## All data here is fabricated

Every case, person, company, lawyer and document under `fixtures/` and `seed.py` is
invented for development. No real case or client is represented.
