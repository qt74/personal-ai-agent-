# Roadmap

## Done — v0.2

- 10 employees with explicit permissions, activate/deactivate, employee file page
- Three operating modes + emergency stop
- Daily/monthly caps on dollars **and** tokens, enforced by refusing runs
- Projects, and a ledger that keeps realized and projected apart
- Financial strip, 2D office floor, approvals queue, cost meters
- In-app voice: spoken daily summary + a small confirmed command set
- PWA (installable, offline shell), daily SQLite backups
- 37 tests, including prompt-injection and no-double-counting

## Next — only once the plan's gating questions are answered

These are blocked on facts, not on code (`docs/PLAN-AR.md` §13): age/eligibility,
licensing status, and how money can actually be received.

1. **Weekly report** with charts, on top of the data the ledger already holds.
2. **n8n handoff** — export an approved task as a workflow the owner runs.
3. **Client pipeline** — the 30-prospect list and conversation log as first
   class records instead of memory entries.

## Deferred, with reasons

- **3D office (React Three Fiber).** Costs a week of build and adds nothing to
  revenue in month one. The 2D floor ships the same information now. Revisit
  after the first realized riyal.
- **Next.js / Supabase rewrite.** The current stack costs nothing and has no
  dependencies to break. Revisit when something actually needs server-side
  rendering or multi-user access.
- **Outbound phone calls.** Needs a telephony number: a recurring monthly cost
  plus identity verification and telecoms rules. In-app voice covers the need
  at zero cost until there is income.
- **Per-model exact pricing.** Useful, but the token caps already bound spend.
