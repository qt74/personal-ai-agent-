# Personal AI OS

Abdelrahman's private AI company: specialized agents, real status, approvals
before consequential actions, editable memory, and cost tracking — Arabic and
English. v0.2, Python standard library only (no pip installs).

## v0.2 — the Best-Self Engine (`engine.py`)

The company now works without you checking in. You set **goals**; the engine
runs **cycles** on its own:

```
goal ─► Chief plans ─► Research ─► Strategist DECIDES ─► Executor ships ─► Chief: NEXT step
          ▲                          │ decision log (FINAL)                         │
          └──────────────────────────┴──────────── next cycle ◄────────────────────┘
```

- **Doctrine** — every agent shares one operating code: decide at ~70%
  information, every option list ends with a pick, produce the thing itself,
  mark anything unverified as `[VERIFY]`.
- **Decision log** — the Strategist writes each call once with a confidence
  and a `revisit_if` trigger. Later cycles see them as FINAL and build on
  them instead of re-deciding. You can reverse one from the dashboard.
- **Autopilot** — a background thread works the highest-priority, least
  recently touched goal every `interval_min` (default 60) and writes a daily
  digest at 21:00 Qatar time. Switch: dashboard toggle or
  `POST /api/autopilot {"autopilot": true}`.
- **Autonomy** — `full` (default): real-world actions an executor proposes
  (send / publish / spend / book) are auto-approved into the **Outbox** and
  dispatched by a connector. `gated`: they wait for your approval. No
  connectors ship yet, so approved actions sit as `ready` — nothing is ever
  faked as sent. Add one with `engine.dispatchers["send"] = fn`.
- **Guard rails that need no check-ins** — daily token cap and USD cap
  (cycles stop with `budget_stop`), kill switch (autopilot off), every step
  audited, interrupted work marked `interrupted` after a restart.
- **Seed goals** — on first start, `seed_goals.json` loads six goals (finals,
  AeroScan, Elegant Baby, coffee shop, this OS, house search). Edit the file
  before first run, or edit goals in the dashboard.

Turn it on for real:

```bash
ANTHROPIC_API_KEY=... PRICE_PER_1K_TOKENS_USD=0.006 python3 app.py
# then flip Autopilot on in the dashboard
```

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
