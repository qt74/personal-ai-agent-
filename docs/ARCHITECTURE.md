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
