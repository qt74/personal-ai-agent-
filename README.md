# Personal AI OS

Abdelrahman's private AI company: specialized agents, real status, approvals
before consequential actions, editable memory, and cost tracking — Arabic and
English. v0.3, Python standard library only (no pip installs).

## v0.3 — your digital company (built from the master prompt)

**12 employees:** AI CEO, Research, Strategy, Execution, Developer, Marketing &
Content, Finance, Personal Assistant, Academic, Business, Quality Control,
Cybersecurity. Pause or resume any of them except the CEO.

**How a goal gets worked (no check-ins needed):**

```
goal ─► CEO plans ─► Research ─► Strategy DECIDES ─► Executor delivers ─► QA reviews
          ▲                        │ decision log (FINAL)       │ (one redo)   │
          └── CEO: NEXT step + LESSON ◄── Security guard ─► Outbox ─► ask you / auto
```

- **Doctrine**: every employee works by the same rules: decide at ~70% of the
  info, ship the thing itself, mark anything unverified `[VERIFY]`, Qatari
  law + halal + platform terms, never impersonate you or claim to be human,
  never promise profit.
- **Quality Control** reviews every deliverable, sends it back once with
  specific fixes, and blocks delivery if it still fails.
- **Cybersecurity** (rule-based, not a model): redacts API keys, passwords
  and card numbers from all output, blocks actions that contain them,
  enforces which employee may propose which action, and blocks floods of
  actions in a single cycle.
- **Permissions**: send / publish / book / share can be set to *Ask* or *Auto*.
  Spending money and signing are always locked to *Ask*. By default
  everything asks.
- **Finance**: a $50 trial budget (editable). The ledger keeps *actual* and
  *expected* money apart, in QAR and USD. AI usage cost is counted as an
  expense. Work stops at the budget, and a spend bigger than what's left is
  blocked even after you approve it.
- **Emergency stop**: one button halts everything. Running cycles stop at
  the next step, autopilot switches off, and no actions go out.
- **Memory**: editable memory, a final decision log, lessons learned per goal,
  and a full JSON export.
- **Daily report** at 21:00 Qatar time with your 9 required sections, using
  real numbers only.
- **Dashboard**: 5 tabs (Overview, Goals, Team, Money, System), EN/AR, works on
  phones, installable on the iPhone home screen (Share → Add to Home Screen).
- **Seed goals** (`seed_goals.json`): finals, AeroScan, the income department,
  Elegant Baby, the opportunities radar, daily life, the coffee shop, this OS,
  and the house search.

Run it for real:

```bash
ANTHROPIC_API_KEY=... PRICE_PER_1K_TOKENS_USD=0.006 APP_TOKEN=pick-a-long-secret python3 app.py
# open the dashboard, enter the token once, then switch Autopilot on
```

Set `PRICE_PER_1K_TOKENS_USD` to your model's blended price. Without it, AI
cost shows $0 and only the token cap protects the budget.

### Status vs the master prompt

| Area | Status |
|---|---|
| Employees, tasks, goals, autonomous cycles, decision log | ✅ working, tested |
| QA review + redo, security guard, permissions, approvals center | ✅ working, tested |
| Finance: budget, actual vs expected, cost per employee/project | ✅ working, tested |
| Emergency stop, notifications, activity log, daily report | ✅ working, tested |
| Memory review/edit/delete/export, lessons learned | ✅ working, tested |
| PWA install, token login | ✅ working (use HTTPS/Tailscale for remote access) |
| Web research by agents | ❌ needs a search API key + a research tool (next) |
| Gmail / Calendar / Drive / GitHub / Higgsfield connectors | ❌ need OAuth apps or API keys from you |
| Actually sending/publishing/paying | ❌ the Outbox is ready; each needs its connector |
| 3D office (React Three Fiber), voice chat, push notifications | ❌ later phase; the APIs it needs already exist |
| Next.js/TypeScript/Supabase rewrite | ⏸ not done: the Python core works; migrate when hosting is decided |
| Always-on 24/7 hosting | ❌ needs a host with a persistent disk (Render's free plan wipes SQLite) |

## What's in v0.1

- **Agents** — Chief of Staff, Research, Strategist, Business, Academic, Life & Ops. Status is derived
  from real task state (idle / waiting approval / working), never simulated.
- **Tasks** — assign to an agent with a mode (`CONSULT`, `REVIEW`, `IMPROVE`,
  `EXECUTE`). Tasks flagged *requires approval* cannot run until the CEO
  approves them in the approvals queue (the API returns `409` otherwise).
- **Memory** — editable key/value memory, included in agent prompts.
- **Costs** — every run logs provider, model, tokens and an estimated cost.
- **Audit log** — task creation, approvals, runs, memory and setting changes.
- **ECO mode** — smaller token budget per run (on by default).
- **Dashboard** — mobile-first, EN/AR toggle with RTL.

## Run it

```bash
python3 app.py            # http://127.0.0.1:8787
```

Or with Docker:

```bash
docker compose up --build # http://127.0.0.1:8787
```

## Model provider

With no key set, the app runs in clearly labelled **demo mode** (a planning
template — no AI runs, nothing is faked). To use a real model, set one key in
the environment (never commit keys):

```bash
ANTHROPIC_API_KEY=... python3 app.py     # or OPENAI_API_KEY=...
```

See `.env.example` for all settings, including `APP_TOKEN` (require a token
for the API — set this before exposing the app beyond localhost, e.g. via
Tailscale) and `PRICE_PER_1K_TOKENS_USD` for cost estimates.

## Tests

```bash
python3 -m unittest discover -s tests -v
```

## Roadmap

See `docs/ROADMAP.md`. Architecture notes: `docs/ARCHITECTURE.md`.
