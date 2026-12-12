# Personal AI OS

Abdelrahman's private AI company: specialized agents, real status, approvals
before consequential actions, editable memory, and cost tracking — Arabic and
English. MVP v0.1, Python standard library only (no pip installs).

## What's in v0.2

- **Agents** — Chief of Staff, Research, Business, Academic. Status is derived
  from real task state (idle / waiting approval / working), never simulated.
- **Tasks** — assign to an agent with a mode (`CONSULT`, `REVIEW`, `IMPROVE`,
  `EXECUTE`). Tasks flagged *requires approval* cannot run until the CEO
  approves them in the approvals queue (the API returns `409` otherwise).
- **Memory** — editable key/value memory, included in agent prompts.
- **Costs** — every run logs provider, model, tokens and an estimated cost.
- **Audit log** — task creation, approvals, runs, memory and setting changes.
- **ECO mode** — smaller token budget per run (on by default).
- **Community library** — the 72 resources from
  [AI with Hazim · مكتبة المجتمع](https://www.hazimai.com/community-resources),
  bundled offline in `data/resources.json`: full text, 319 external links and
  152 install commands, searchable in Arabic or English and filterable by the
  11 categories. Any resource can be **sent to an agent** as a real task — the
  whole resource travels as context, routed to the agent that owns that
  category, and anything carrying shell commands is approval-gated by default.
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

## Refreshing the library

`data/resources.json` ships with the repo, so the app works offline. To
re-crawl the source site (adds new resources, updates changed ones):

```bash
python3 tools/sync_resources.py
```

### Library API

| Method | Endpoint | What it does |
| --- | --- | --- |
| GET | `/api/resources?q=&category=` | Search / filter (Arabic or English) |
| GET | `/api/resources/categories` | Categories with counts |
| GET | `/api/resources/<slug>` | One resource in full |
| POST | `/api/resources/<slug>/task` | Create an agent task from it |

`POST` body: `{"question": "...", "agent_id": "research", "mode": "CONSULT",
"requires_approval": true}` — all optional; the agent and the approval flag
are chosen from the resource when omitted.

## Tests

```bash
python3 -m unittest discover -s tests -v
```

## Roadmap

See `docs/ROADMAP.md`. Architecture notes: `docs/ARCHITECTURE.md`.
