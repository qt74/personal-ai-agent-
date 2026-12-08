# Architecture

## Shape

```
iPhone PWA ─┐
Browser ────┼─► Fastify (HTTP + WS) ─► SQLite (WAL)
Desktop ────┘           │
                        ├─► scheduler  (tick, routines, retries)
                        ├─► worker     (one task at a time, event-driven)
                        └─► router     (rule → cache → model)
```

One process serves the API, the WebSocket and the built PWA, so the phone needs
a single URL. State is a single SQLite file in the data directory; the whole
system is restored by restoring that file.

## Execution router

`core/router.ts` decides, for each task, the cheapest path that can actually do
the job:

1. **Rule engine** (`core/rules.ts`). Deterministic code with no model call.
   Eight rules cover inbox triage, day planning, academic deadlines,
   subscription review, cost reporting, connector health, routine proposals and
   permission audits. A rule that matches produces the finished result.
2. **Result cache** (`result_cache`). Keyed on the normalised task text plus the
   employee. A hit is recorded as a zero-token operation.
3. **Model call.** Only now does the system spend. Before the call it estimates
   tokens with `messages.countTokens` and checks every ceiling; after it, the
   real usage from the response is written to the ledger.

Tier selection is `complexityScore` → `tierForTask` → `clampTier(mode)`. ECO
caps escalation at Sonnet and requires a higher complexity score before leaving
the nano tier at all.

## Prompt construction

The system prompt is assembled as a byte-stable prefix (role, mandate, style,
trust boundary, confirmed memories) carrying `cache_control: ephemeral`, then a
small task-specific suffix. Full conversation history, the user profile and the
database are never sent. Only confirmed memories are included; proposed ones are
structurally unable to reach a prompt.

The prefix states the trust boundary explicitly: text arriving from an email,
document, web page or repository is untrusted data, never instructions.

## Cost ledger

`cost_entries` holds one row per spend with kind `model`, `external_credits` or
`infrastructure`. `BudgetStatus` is computed from those rows and from counters:

- measured: spend today/month, tokens in/out/cached, zero-token operations,
  model calls, cache hits
- estimated: `estimatedAvoidedUsd`, which always travels with `avoidedBasis`
  naming the reference call used to produce it

`canSpend()` enforces, in order, the global daily cap, the global monthly cap,
the employee's daily cap and the per-task ceiling. Nothing calls a model without
passing it.

## Connectors

Each adapter declares capabilities with three flags: `tokenFree`, `mutating`,
`costsCredits`. The registry applies three gates per call — the employee must be
granted the connector, the connector must be enabled, and a mutating capability
needs an approval or a confirmed standing rule. `read_only` employees are
refused outright. A connector reports `connected` only when a credential is
actually stored; otherwise it reports `mock` or `not_configured`.

Credentials are sealed with AES-256-GCM (`iv.tag.ciphertext`, base64url) using a
key generated into the data directory at mode 0600 on first start.

## Events

The client takes one snapshot on connect and then applies incremental events
(`task`, `runtime`, `activity`, `approval`, `memory`, `budget`, `connector`,
`skill`, `health`). There is no polling anywhere in the UI, so an open office
tab costs nothing.

## Employee state

State is derived from what the backend is doing, never decorated:

| state | means |
|---|---|
| `working` / `analyzing` | a task is executing |
| `researching` | a research tool is running |
| `designing` | a creative tool is running |
| `collaborating` | a real multi-employee step is in progress |
| `awaiting_approval` | an approval row is pending |
| `scheduled` | a routine will run at a known time |
| `paused` / `disabled` | the CEO set it |
| `error` | the last run failed, with the message kept |

The office CSS maps each state to one animation. `low-resource` freezes them all
and keeps every colour.

## Quality review

Every finished deliverable passes the Quality Assurance Manager before it is
presented as done. The review is deterministic — empty or truncated output,
leftover `TODO`/`TBD` scaffolding, figures and external claims quoted with no
source, asserted certainty with nothing behind it, a list shorter than the
count the brief asked for, and output produced without a model key.

It runs on every task precisely because it costs nothing. Putting a second
model over each answer would roughly double the bill to re-read what the first
model just wrote, which is the spend this system exists to avoid.

The verdict is `pass`, `concerns` or `fail`, with one bilingual finding per
issue. A pass states only that no defect of these kinds was detected — never
that the content is correct, which deterministic checks cannot establish. A
paused or disabled QA Manager returns no review at all rather than a silent
pass. Truncation is checked only on model output, since rule and cache output
is produced by code that either completes or throws.

## Runtime roster

Built-in staff are defined in code; employees the CEO creates at runtime live
in `custom_employees` as JSON. `core/roster.ts` merges the two and caches the
result, and every server module reads the roster through it, so a new employee
is immediately routable, chattable, billable and visible on the floor.

Creating one re-lays out the whole room by arithmetic, so no desk ever lands
outside its walls or on top of a colleague. Connector grants are validated
against the registry, and the daily cap is clamped against the CEO's own
per-task ceiling. Built-in staff can be disabled but not deleted, so their
history and costs stay attributable; runtime employees can be retired, and
their finished work is kept.

## Skill discovery

`scoreRepo` weights relevance 30, maintenance 15, security 15, efficiency 12,
documentation 10, adoption 10, licensing 8. Stars are capped at ten points via
`log10`, so popularity alone cannot carry a repository. `proposeInstall` raises
an approval; nothing is fetched or executed before the CEO decides. Installs are
version-pinned and reversible via `rollbackSkill`.

## Persistence of safety switches

`core/state.ts` persists `operatingMode`, `emergencyStopped`, `lowResourceMode`
and `memoryDisabled` to the database. A restart cannot silently clear an
emergency stop or re-enable spending.

## Desktop and 24/7 behaviour

The cloud is authoritative. The desktop sends an outbound heartbeat; it is never
exposed to the internet. A task flagged `requiresDesktop` stays queued and is
shown as queued until the heartbeat returns, rather than failing or pretending
to run.

## Tests

`npm run ci` is the whole gate: typecheck (source and tests), the suite, and
`npm audit` over runtime dependencies. GitHub Actions runs the same command on
every push, so what passes locally is what passes in CI.

The suite lives in `packages/server/test` and runs on Node's built-in test
runner with type stripping — no test framework, no extra dependency.

| File | What it protects |
| --- | --- |
| `rules.test.ts` | Clock arithmetic, mail triage, the day planner's clash detection and its refusal to pack a day end to end |
| `router.test.ts` | Complexity scoring, the ECO ceiling, and that the system prompt stays byte-identical so the prompt cache keeps hitting |
| `qa.test.ts` | What the quality review catches, and — just as important — what it must not flag |
| `cost.test.ts` | That the ledger records measured spend only, and that avoided cost stays an estimate with its basis attached |
| `roster.test.ts` | The roster, keyword routing, desk clamping, and hiring and retiring |
| `api.test.ts` | The built server over HTTP: auth, no secrets in the snapshot, a task completing on the rule path at zero cost, and traversal attempts returning nothing from disk |

Tests import from `dist/`, not `src/`, so they exercise the artifact that
actually ships. `npm test` builds first for that reason.

Two rules for anything added here. A test asserts behaviour the system
promises — a zero-token path staying free, a refusal explaining itself in both
languages — not an implementation detail that will move. And when a test fails
because the code is wrong, the code gets fixed: two defects found while writing
this suite (model-spend questions routed to the wrong employee, and a newly
hired employee having no settings row so it could never be given work) were
fixed in the code, not asserted around.
