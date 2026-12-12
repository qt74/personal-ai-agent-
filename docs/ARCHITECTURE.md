# Architecture

## Shape

One Python file (`app.py`), the standard library only, SQLite for storage, and
a static dashboard served from `static/`. No build step, no dependencies, no
monthly bill. That is a deliberate trade: the plan's budget is $50 and the main
real cost is model tokens, so the software itself must cost nothing to run.

```
browser (PWA, ar/en, RTL)
   |  fetch /api/*            X-App-Token
   v
ThreadingHTTPServer  ->  Handler  ->  Store (SQLite)
                                        |
                                        +-> provider: demo | anthropic | openai
```

## Data model

| Table | Holds |
|-------|-------|
| `agents` | the 10 employees: names (en/ar), role, `active`, `permissions` |
| `tasks` | title, employee, mode, prompt, `requires_approval`, status, result, `project_id` |
| `projects` | the things that can earn money |
| `ledger` | `kind` (revenue/expense) × `state` (realized/projected), amount in QAR, optional project |
| `costs` | per-run provider, model, tokens, estimated USD |
| `memory` | editable key/value, injected into every system prompt |
| `audit` | every creation, approval, run, setting and money change |
| `settings` | operating mode, emergency stop, caps, capital, FX rate |

## The three rules the code enforces

**1. Nothing consequential happens without the owner.**
`Store._gate_run` is the single place a run can be refused, and it checks, in
order: emergency stop → manual mode → `EXECUTE` always needs approval → the
task's own approval flag → spend caps. `create_task` forces the approval flag
on for any `EXECUTE` task even when the caller passes `requires_approval:
false`, so the gate cannot be dodged at creation time.

**2. An employee cannot grow its own powers.**
`EMPLOYEE_PERMISSIONS` and `OWNER_ONLY_POWERS` are disjoint by construction and
`set_agent_permissions` rejects anything outside the first list. The operating
mode, the emergency stop and the caps are deliberately absent from
`WRITABLE_SETTINGS`, and no code path from a task's text reaches any setter. A
model's reply is stored as a string and rendered; it is never interpreted.

**3. A riyal is counted exactly once.**
Revenue carries a `project_id`, never an `agent_id`. The employee page shows
the projects an employee worked on and that project's revenue, labelled as the
project's, not theirs — so two employees on one project both surface the same
figure without the company total moving. AI spend is summed from `costs` into
one line (`realized.ai_cost_qar`) and is not expected in the ledger too.
Projected money lives in its own branch of the summary and is never added to a
realized total.

## Deliberate limits

- **Local-first.** Binds to `127.0.0.1` by default. Continuous operation needs
  a machine that stays on; close the laptop and the company sleeps. A cloud
  server would be a recurring cost, which the budget does not yet carry.
- **The summary is computed, not generated.** `daily_summary` reads the
  database and formats it. No model is involved, so it cannot hallucinate a
  number, and an empty database says "no data" rather than showing a zero that
  looks like a result.
- **Cost estimates are estimates.** `PRICE_PER_1K_TOKENS_USD` is a single
  blended rate, not real per-model input/output pricing. Token counts are exact
  (they come from the provider), so the token caps are the reliable brake.
- **Dollar caps are checked before a run, not during.** A single very large run
  can cross a cap; the next one is refused. The ECO setting bounds each run's
  output to keep that overshoot small.
