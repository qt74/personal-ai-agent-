# Personal AI OS

Abdelrahman's private AI company: specialized agents, real status, approvals
before consequential actions, editable memory, and cost tracking — Arabic and
English. MVP v0.1, Python standard library only (no pip installs).

## What's in v0.1

- **Agents** — Chief of Staff, Research, Business, Academic. Status is derived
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

## Legal Sync AI (`legal_sync/`)

A separate, self-contained integration layer that moves court updates into a law firm's
case management system without manual re-typing, with a lawyer approving anything that
carries legal consequence. Standard library only, 94 tests, synthetic data.

```bash
python3 -m legal_sync.seed legal_sync.db   # synthetic cases
python3 -m legal_sync.server               # http://127.0.0.1:8808
```

See [`legal_sync/README.md`](legal_sync/README.md) and
[`legal_sync/docs/`](legal_sync/docs/) — start with the feasibility report.

## Roadmap

See `docs/ROADMAP.md`. Architecture notes: `docs/ARCHITECTURE.md`.
