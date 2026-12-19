# Architecture — v0.3

Single Python file (`app.py`, standard library only) + static dashboard.
SQLite (`personal_ai_os.db`) is the only state. No build step, no pip deps,
so it runs the same on a laptop (Docker Desktop/WSL2), a small VPS, or any
container host.

## Components

- **Store** — SQLite tables: `agents`, `tasks`, `memory`, `costs`, `audit`,
  `settings`. Agent status is computed from task states, so the dashboard
  shows real status only.
- **Providers** — `DemoProvider` (no key; clearly labelled template, never
  fakes model work), `AnthropicProvider`, `OpenAIProvider`. Keys come from
  environment variables only and are never written to the DB or logs.
  ECO mode caps `max_tokens` (512 vs 2048).
- **Approval gate** — tasks with `requires_approval=1` can only run from
  status `approved`; `POST /api/tasks/{id}/run` returns `409` otherwise.
  This is the enforcement point for "ask before spending/publishing/sending".
- **HTTP API** — JSON under `/api/*`; optional `APP_TOKEN` auth
  (`X-App-Token` header). Static dashboard served from `static/`.

## Security notes

- Binds to `127.0.0.1` by default. Before exposing (Tailscale, LAN, cloud),
  set `APP_TOKEN` and keep the port private where possible.
- No credentials in memory, code or DB. `.env` is git-ignored.
- Every state change writes an audit row.

## Deliberately not in v0.1

Email/calendar integrations, scheduling/briefings, multi-agent chaining,
voice, virtual-office 3D, multi-user auth. See ROADMAP.md.

## Best-Self Engine (v0.2, `engine.py`)

- Tables: `goals`, `cycles`, `decisions`, `actions`; `tasks` gains
  `goal_id`, `cycle_id`, `step`. Migrations run on start.
- `Engine.run_cycle(goal)` — Chief returns a JSON plan (validated; unknown
  agents dropped; a Strategist step is forced; garbage → fallback core loop),
  steps run in order with prior outputs as context, Strategist output →
  `decisions` (status `final`), executor ```actions``` blocks → `actions`,
  Chief summary → `goals.next_step` from its `NEXT:` line.
- One cycle at a time (lock). Budget checked before every model call.
- Autopilot thread polls every 60 s: off → nothing; over budget → nothing;
  after `digest_hour` → one digest per Qatar day; else the next goal by
  priority, then least recently cycled, respecting `interval_min`.
- `DOCTRINE` (shared system prompt) is in `engine.py`; app.py's providers
  prepend it to every agent call.

## v0.3 additions

- Tables: `ledger` (kind, amount, currency, actual|expected), `lessons`;
  `agents.enabled`; `tasks.qa_status`; `actions.agent_id/amount/currency`.
- Executor step → QA (`expect="qa"`, JSON pass/issues) → one redo → QA again.
  Actions are recorded only when QA passed (or QA is paused).
- `_record_action`: security scan → employee permission → per-cycle limit →
  policy (ask/auto; spend+sign always ask) → `_dispatch` (halt check, budget
  check for spend, connector or `ready`).
- `_check_budget` before every model call: daily tokens, daily USD, total
  budget (ledger expenses + AI cost).
- Endpoints: `/api/overview`, `/api/finance`, `/api/ledger`, `/api/permissions`,
  `/api/notifications`, `/api/lessons`, `/api/memory/export`, `/api/report`,
  `/api/emergency-stop`, `/api/release`, `/api/agents/{id}/pause|resume`.
- PWA: `static/manifest.webmanifest`, `static/sw.js` (caches the shell, never
  the API).
