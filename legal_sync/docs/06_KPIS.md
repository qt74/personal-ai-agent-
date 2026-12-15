# Key performance indicators — and how they are measured

One rule governs this document: **a number is shown only if it was measured.** Where no
measurement exists, the dashboard displays "not measured yet" rather than an estimate.
`GET /api/overview` returns `null` for time saved until a real baseline is recorded, and
that behaviour is enforced by a test (`test_time_saved_is_null_until_a_baseline_is_measured`).

## 1. Baseline first

Before deployment, record the current manual process with a stopwatch for 10–20 cases:

```bash
curl -X POST localhost:8808/api/measure \
  -H 'Content-Type: application/json' \
  -d '{"kind":"manual_baseline","case_id":1,"seconds":540,"note":"4 documents, typed by hand"}'
```

Measure the whole loop: opening the portal, finding updates, downloading, reading, typing,
attaching, updating dates. Record who did it and how many documents it covered. Without
this baseline, no claim about time saved can be made honestly.

## 2. Indicators

### Efficiency
| KPI | How it is obtained | Available now |
|---|---|---|
| Manual minutes per case (baseline) | Stopwatch, `POST /api/measure` | Needs the firm |
| Automated seconds per sync run | Recorded automatically each run | ✅ |
| Time saved per case | baseline − automated, only when both exist | Needs the firm |
| Manual data-entry reduction | Fields auto-applied ÷ fields that changed | ✅ |
| Administrative hours saved per month | Time saved × cases synchronised | Needs the firm |

### Accuracy
| KPI | How it is obtained | Available now |
|---|---|---|
| Field-level extraction accuracy | `python3 -m legal_sync.evaluate` against a gold set | ✅ on synthetic data only |
| Document-type classification accuracy | Same harness | ✅ on synthetic data only |
| Case-matching accuracy | Approved-vs-corrected rate in the review queue | After real use |
| Reviewer correction rate | Share of approvals where the value was edited | ✅ (`origin='human_edit'`) |

> **The accuracy figures in [09_TEST_REPORT.md](09_TEST_REPORT.md) are measured on a
> synthetic set authored alongside the rules.** They prove the engine handles the layouts
> it was built for. They are not a production figure. To produce one: take 20–50 real
> documents per type, anonymise them, write the answer key *without looking at the rules*,
> add them to `fixtures/`, and re-run the harness. Only that number should ever be quoted
> to the firm's management or to a client.

### Reliability
| KPI | How it is obtained | Available now |
|---|---|---|
| Sync success rate | `sync_runs` by status | ✅ |
| Duplicate records created | Must stay zero; hash idempotency, covered by test | ✅ |
| Documents unmatched to a case | Count of `case_match` review items | ✅ |
| Update latency (court publication → firm record) | `published_at` → `field_values.created_at` | Once the portal supplies publication dates |
| System availability | Infrastructure monitoring | Deployment step |

### Oversight
| KPI | How it is obtained | Available now |
|---|---|---|
| Share of updates needing human review | review items ÷ total proposed | ✅ |
| Review queue age | `created_at` of open items | ✅ |
| Security events | `security_events` | ✅ |
| Critical fields auto-applied | Must remain **zero** — covered by test | ✅ |

### Cost
Operating cost per case and per document: from the firm's actual infrastructure bills,
once deployed. See [05_ROADMAP_AND_COSTS.md](05_ROADMAP_AND_COSTS.md).

## 3. Targets

Targets are set with the firm after the baseline exists. Two are non-negotiable from day
one, because they are correctness properties rather than aspirations:

- **Zero** critical fields applied without a human approval.
- **Zero** duplicate records from repeated synchronisation.

Both are asserted by the test suite, so a regression fails the build.
